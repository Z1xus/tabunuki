const std = @import("std");
const wire = @import("wire.zig");
const Io = std.Io;
const Value = std.json.Value;

const manifest = @embedFile("manifest");
const tools = @embedFile("tools.json");
const file_chunk = 720 * 1024;
const instructions =
    \\Controls the user's real browser with their logins. Every call names its tab, so agents can work in parallel.
    \\Start with open, or tabs to find an existing tab. Batch steps in one act call. act returns what changed, so you rarely need look.
    \\Targets are a ref from the page (e12), visible text or label (Sign in), or a CSS selector.
;

const Method = enum { initialize, ping, @"tools/list", @"tools/call" };

const Call = struct {
    agent: []const u8,
    name: []const u8,
    arguments: Value,
};

const Reply = struct {
    result: Value = .null,
    image: ?[]const u8 = null,
    wantsFiles: bool = false,
};

const Output = struct {
    io: Io,
    writer: *Io.Writer,
    mutex: Io.Mutex = .init,

    fn send(output: *Output, message: anytype) !void {
        try output.mutex.lock(output.io);
        defer output.mutex.unlock(output.io);
        try output.writer.print("{f}\n", .{std.json.fmt(message, .{})});
        try output.writer.flush();
    }

    fn result(output: *Output, id: Value, value: anytype) !void {
        try output.send(.{ .jsonrpc = "2.0", .id = id, .result = value });
    }

    fn fail(output: *Output, id: Value, code: i32, message: []const u8) !void {
        try output.send(.{ .jsonrpc = "2.0", .id = id, .@"error" = .{ .code = code, .message = message } });
    }
};

pub fn run(init: std.process.Init) !void {
    var write_buffer: [64 * 1024]u8 = undefined;
    var stdout = Io.File.stdout().writerStreaming(init.io, &write_buffer);
    var output: Output = .{ .io = init.io, .writer = &stdout.interface };

    var stdin = Io.File.stdin().readerStreaming(init.io, try init.arena.allocator().alloc(u8, 8 * 1024 * 1024));
    var agent: []const u8 = "Unknown agent";
    var calls: Io.Group = .init;
    defer calls.cancel(init.io);
    while (true) {
        const line = stdin.interface.takeDelimiter('\n') catch |err| switch (err) {
            error.StreamTooLong => {
                try output.fail(.null, -32600, "Request too long");
                _ = stdin.interface.discardDelimiterInclusive('\n') catch |end| switch (end) {
                    error.EndOfStream => break,
                    else => return end,
                };
                continue;
            },
            else => return err,
        } orelse break;
        var arena: std.heap.ArenaAllocator = .init(init.gpa);
        defer arena.deinit();
        const message = std.json.parseFromSliceLeaky(Value, arena.allocator(), line, .{ .allocate = .alloc_always }) catch {
            try output.fail(.null, -32700, "Invalid JSON");
            continue;
        };
        try answer(init, &arena, message, &agent, &output, &calls);
    }
    try calls.await(init.io);
}

fn answer(init: std.process.Init, arena: *std.heap.ArenaAllocator, message: Value, agent: *[]const u8, output: *Output, calls: *Io.Group) !void {
    if (message != .object) return output.fail(.null, -32600, "Invalid request");
    const id = message.object.get("id") orelse .null;
    const name = message.object.get("method") orelse .null;
    if (name != .string) return output.fail(id, -32600, "Invalid method");
    if (id == .null) return;
    if (id != .integer and id != .string) return output.fail(.null, -32600, "Invalid id");
    const method = std.meta.stringToEnum(Method, name.string) orelse return output.fail(id, -32601, "Unknown method");
    const params = message.object.get("params") orelse .null;
    switch (method) {
        .initialize => {
            const version = if (params == .object) params.object.get("protocolVersion") orelse .null else .null;
            if (version != .string) return output.fail(id, -32602, "Missing protocol version");
            const client = params.object.get("clientInfo") orelse .null;
            const client_name = if (client == .object) client.object.get("title") orelse client.object.get("name") orelse .null else .null;
            if (client_name == .string) agent.* = try init.arena.allocator().dupe(u8, client_name.string);
            try output.result(id, .{
                .protocolVersion = version,
                .capabilities = .{ .tools = @as(struct {}, .{}) },
                .serverInfo = try std.json.parseFromSliceLeaky(struct { name: []const u8, version: []const u8 }, arena.allocator(), manifest, .{ .ignore_unknown_fields = true }),
                .instructions = instructions,
            });
        },
        .ping => try output.result(id, @as(struct {}, .{})),
        .@"tools/list" => try output.result(id, .{ .tools = try std.json.parseFromSliceLeaky(Value, arena.allocator(), tools, .{}) }),
        .@"tools/call" => {
            const tool = if (params == .object) params.object.get("name") orelse .null else .null;
            if (tool != .string) return output.fail(id, -32602, "Missing tool name");
            const call: Call = .{ .agent = agent.*, .name = tool.string, .arguments = params.object.get("arguments") orelse .{ .object = .empty } };
            try calls.concurrent(init.io, answerCall, .{ init, arena.*, id, call, output });
            arena.* = .init(init.gpa);
        },
    }
}

fn answerCall(init: std.process.Init, call_arena: std.heap.ArenaAllocator, id: Value, call: Call, output: *Output) Io.Cancelable!void {
    var arena = call_arena;
    defer arena.deinit();
    const outcome = callBrowser(init, arena.allocator(), call);
    (if (outcome) |value| output.result(id, value) else |err| output.result(id, .{
        .content = .{.{ .type = "text", .text = describe(err) }},
        .isError = true,
    })) catch return error.Canceled;
}

fn describe(err: anyerror) []const u8 {
    return switch (err) {
        error.CannotReadFile => "Couldn't read one of the files.",
        error.BrowserClosed => "The browser is closed, or the Tabunuki extension is off.",
        error.CannotSave => "Couldn't save the screenshot there.",
        error.EndOfStream => "The browser closed during the call.",
        error.NotAnImagePath => "Save screenshots as .png or .jpg.",
        error.RequestTooLong => "The request is over 1 MB. Split it up.",
        else => @errorName(err),
    };
}

fn callBrowser(init: std.process.Init, arena: std.mem.Allocator, call: Call) !Value {
    const path = try imagePath(call);
    var reply = try ask(init, arena, call);
    if (reply.wantsFiles) reply = try ask(init, arena, try sendFiles(init, arena, call));
    if (reply.image) |image| {
        const decoder = std.base64.standard.Decoder;
        const bytes = try arena.alloc(u8, try decoder.calcSizeForSlice(image));
        try decoder.decode(bytes, image);
        Io.Dir.cwd().writeFile(init.io, .{ .sub_path = path orelse return error.UnexpectedImage, .data = bytes }) catch return error.CannotSave;
    }
    return reply.result;
}

fn ask(init: std.process.Init, arena: std.mem.Allocator, call: anytype) !Reply {
    const request = try std.fmt.allocPrint(arena, "{f}", .{std.json.fmt(call, .{})});
    if (request.len > wire.max_request) return error.RequestTooLong;

    const stream = try connect(init.io, try wire.address(init, arena));
    defer stream.close(init.io);
    var writer = stream.writer(init.io, &.{});
    try wire.write(&writer.interface, request);
    var buffer: [64 * 1024]u8 = undefined;
    var reader = stream.reader(init.io, &buffer);
    const frame = try wire.read(arena, &reader.interface, wire.max_reply);
    return std.json.parseFromSliceLeaky(Reply, arena, frame, .{ .ignore_unknown_fields = true });
}

const FileCall = struct {
    steps: []const struct { files: []const []const u8 = &.{} },
};

fn sendFiles(init: std.process.Init, arena: std.mem.Allocator, call: Call) !Call {
    const named = try std.json.parseFromValueLeaky(FileCall, arena, call.arguments, .{ .ignore_unknown_fields = true });
    var seed: [16]u8 = undefined;
    init.io.random(&seed);
    const transfer: []const u8 = try arena.dupe(u8, &std.fmt.bytesToHex(seed, .lower));
    var sent: std.StringHashMapUnmanaged(void) = .empty;
    for (named.steps) |step| {
        for (step.files) |path| {
            if (sent.contains(path)) continue;
            try sendFile(init, call.agent, transfer, path);
            try sent.put(arena, path, {});
        }
    }

    var arguments = try call.arguments.object.clone(arena);
    try arguments.put(arena, "transfer", .{ .string = transfer });
    return .{ .agent = call.agent, .name = call.name, .arguments = .{ .object = arguments } };
}

fn sendFile(init: std.process.Init, agent: []const u8, transfer: []const u8, path: []const u8) !void {
    const file = Io.Dir.cwd().openFile(init.io, path, .{}) catch return error.CannotReadFile;
    defer file.close(init.io);
    var reader = file.readerStreaming(init.io, &.{});
    const chunk = try init.gpa.alloc(u8, file_chunk);
    defer init.gpa.free(chunk);
    while (true) {
        const length = reader.interface.readSliceShort(chunk) catch return error.CannotReadFile;
        var arena: std.heap.ArenaAllocator = .init(init.gpa);
        defer arena.deinit();
        const data = try arena.allocator().alloc(u8, std.base64.standard.Encoder.calcSize(length));
        const arguments = .{ .transfer = transfer, .path = path, .data = std.base64.standard.Encoder.encode(data, chunk[0..length]) };
        _ = try ask(init, arena.allocator(), .{ .agent = agent, .name = "file", .arguments = arguments });
        if (length < chunk.len) return;
    }
}

fn imagePath(call: Call) !?[]const u8 {
    if (!std.mem.eql(u8, call.name, "shot") or call.arguments != .object) return null;
    const path = call.arguments.object.get("path") orelse return null;
    if (path != .string) return error.NotAnImagePath;
    for ([_][]const u8{ ".png", ".jpg", ".jpeg" }) |extension| {
        if (std.ascii.endsWithIgnoreCase(path.string, extension)) return path.string;
    }
    return error.NotAnImagePath;
}

fn connect(io: Io, address: Io.net.UnixAddress) !Io.net.Stream {
    for (0..30) |_| {
        return address.connect(io) catch {
            try Io.sleep(io, .fromMilliseconds(100), .awake);
            continue;
        };
    }
    return error.BrowserClosed;
}
