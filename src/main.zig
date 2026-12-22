const std = @import("std");
const host = @import("host.zig");
const install = @import("install.zig");
const mcp = @import("mcp.zig");

pub fn main(init: std.process.Init) !void {
    const args = try init.minimal.args.toSlice(init.arena.allocator());
    if (args.len == 1) return mcp.run(init);
    const is_chromium = std.mem.startsWith(u8, args[1], "chrome-extension://");
    const is_firefox = args.len == 3 and std.mem.eql(u8, args[2], install.firefox_addon);
    if (is_chromium or is_firefox) return host.run(init);
    if (std.mem.eql(u8, args[1], "install")) return install.run(init);
    std.log.err("Use tabunuki to start the MCP server, or tabunuki install.", .{});
    std.process.exit(2);
}
