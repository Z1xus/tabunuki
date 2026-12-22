const std = @import("std");
const builtin = @import("builtin");
const Io = std.Io;

pub const max_request = 1024 * 1024 - 64;
pub const max_reply = 64 * 1024 * 1024;

pub fn home(init: std.process.Init) ![]const u8 {
    return init.environ_map.get(if (builtin.os.tag == .windows) "USERPROFILE" else "HOME") orelse error.NoHome;
}

pub fn statePath(init: std.process.Init, arena: std.mem.Allocator) ![]const u8 {
    return std.fs.path.join(arena, &.{ try home(init), ".local", "state", "tabunuki" });
}

pub fn address(init: std.process.Init, arena: std.mem.Allocator) !Io.net.UnixAddress {
    return .init(try std.fs.path.join(arena, &.{ try statePath(init, arena), "socket" }));
}

pub fn read(gpa: std.mem.Allocator, reader: *Io.Reader, limit: usize) ![]u8 {
    const len = try reader.takeInt(u32, .little);
    if (len > limit) return error.FrameTooLong;
    const frame = try gpa.alloc(u8, len);
    errdefer gpa.free(frame);
    try reader.readSliceAll(frame);
    return frame;
}

pub fn write(writer: *Io.Writer, frame: []const u8) !void {
    try writer.writeInt(u32, @intCast(frame.len), .little);
    try writer.writeAll(frame);
    try writer.flush();
}
