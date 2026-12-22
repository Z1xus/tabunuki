const std = @import("std");
const builtin = @import("builtin");
const wire = @import("wire.zig");
const Io = std.Io;

const owner_only: Io.File.Permissions = if (builtin.os.tag == .windows) .default_dir else .fromMode(0o700);

const Clients = struct {
    waiting: std.AutoHashMapUnmanaged(u32, Io.net.Stream) = .empty,
    last: u32 = 0,
    mutex: Io.Mutex = .init,

    fn add(clients: *Clients, init: std.process.Init, client: Io.net.Stream) !u32 {
        try clients.mutex.lock(init.io);
        defer clients.mutex.unlock(init.io);
        clients.last +%= 1;
        try clients.waiting.put(init.gpa, clients.last, client);
        return clients.last;
    }

    fn take(clients: *Clients, io: Io, call: u32) !Io.net.Stream {
        try clients.mutex.lock(io);
        defer clients.mutex.unlock(io);
        const entry = clients.waiting.fetchRemove(call) orelse return error.UnknownCall;
        return entry.value;
    }
};

pub fn run(init: std.process.Init) !void {
    const arena = init.arena.allocator();
    var state = try Io.Dir.cwd().createDirPathOpen(init.io, try wire.statePath(init, arena), .{ .permissions = owner_only });
    defer state.close(init.io);
    const lock = try state.createFile(init.io, "lock", .{ .lock = .exclusive, .truncate = false });
    defer lock.close(init.io);
    state.deleteFile(init.io, "socket") catch |err| switch (err) {
        error.FileNotFound => {},
        else => return err,
    };
    const address = try wire.address(init, arena);
    var server = try address.listen(init.io, .{});
    var clients: Clients = .{};
    var accept = try init.io.concurrent(forwardCalls, .{ init, &server, &clients });
    defer accept.cancel(init.io) catch |err| std.log.err("Accept failed: {s}", .{@errorName(err)});
    try routeReplies(init, &clients);
}

fn expire(io: Io, client: Io.net.Stream) void {
    Io.sleep(io, .fromSeconds(10), .awake) catch return;
    client.shutdown(io, .both) catch return;
}

fn forwardCalls(init: std.process.Init, server: *Io.net.Server, clients: *Clients) !void {
    var buffer: [4096]u8 = undefined;
    var stdout = Io.File.stdout().writerStreaming(init.io, &buffer);
    var mutex: Io.Mutex = .init;
    var calls: Io.Group = .init;
    defer calls.cancel(init.io);
    while (true) {
        const client = try server.accept(init.io);
        calls.concurrent(init.io, forwardCall, .{ init, client, clients, &stdout.interface, &mutex }) catch client.close(init.io);
    }
}

fn forwardCall(init: std.process.Init, client: Io.net.Stream, clients: *Clients, browser: *Io.Writer, mutex: *Io.Mutex) void {
    const request = readRequest(init, client) catch return client.close(init.io);
    defer init.gpa.free(request);
    const call = clients.add(init, client) catch return client.close(init.io);
    const message = std.fmt.allocPrint(init.gpa, "{{\"call\":{d},\"request\":{s}}}", .{ call, request }) catch std.process.exit(1);
    defer init.gpa.free(message);
    mutex.lock(init.io) catch return;
    defer mutex.unlock(init.io);
    wire.write(browser, message) catch std.process.exit(1);
}

fn readRequest(init: std.process.Init, client: Io.net.Stream) ![]u8 {
    var timer = try init.io.concurrent(expire, .{ init.io, client });
    defer timer.cancel(init.io);
    var buffer: [4096]u8 = undefined;
    var reader = client.reader(init.io, &buffer);
    const request = try wire.read(init.gpa, &reader.interface, wire.max_request);
    errdefer init.gpa.free(request);
    if (!try std.json.validate(init.gpa, request)) return error.InvalidRequest;
    return request;
}

fn routeReplies(init: std.process.Init, clients: *Clients) !void {
    var buffer: [64 * 1024]u8 = undefined;
    var stdin = Io.File.stdin().readerStreaming(init.io, &buffer);
    var replies: Io.Group = .init;
    defer replies.cancel(init.io);
    while (true) {
        const reply = wire.read(init.gpa, &stdin.interface, wire.max_reply) catch |err| switch (err) {
            error.EndOfStream => std.process.exit(0),
            else => return err,
        };
        errdefer init.gpa.free(reply);
        const client = try clients.take(init.io, try callOf(init.gpa, reply));
        errdefer client.close(init.io);
        try replies.concurrent(init.io, sendReply, .{ init, client, reply });
    }
}

fn sendReply(init: std.process.Init, client: Io.net.Stream, reply: []u8) void {
    defer init.gpa.free(reply);
    defer client.close(init.io);
    var timer = init.io.concurrent(expire, .{ init.io, client }) catch return;
    defer timer.cancel(init.io);
    var writer = client.writer(init.io, &.{});
    wire.write(&writer.interface, reply) catch return;
}

fn callOf(gpa: std.mem.Allocator, reply: []const u8) !u32 {
    var scanner: std.json.Scanner = .initCompleteInput(gpa, reply);
    defer scanner.deinit();
    if (try scanner.next() != .object_begin) return error.InvalidReply;
    const key = try scanner.next();
    if (key != .string or !std.mem.eql(u8, key.string, "call")) return error.InvalidReply;
    const value = try scanner.next();
    if (value != .number) return error.InvalidReply;
    return std.fmt.parseInt(u32, value.number, 10);
}
