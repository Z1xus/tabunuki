const std = @import("std");
const builtin = @import("builtin");
const wire = @import("wire.zig");
const Io = std.Io;

const chromium_extension = "gbjfjdohmodfpbannpldenhgkfmjjdaf";
pub const firefox_addon = "tabunuki@z1x.us";
const firefox_registry_key = "HKCU\\Software\\Mozilla\\NativeMessagingHosts\\tabunuki";
const registry_keys = [_][]const u8{
    "HKCU\\Software\\Chromium\\NativeMessagingHosts\\tabunuki",
    "HKCU\\Software\\Google\\Chrome\\NativeMessagingHosts\\tabunuki",
    "HKCU\\Software\\Microsoft\\Edge\\NativeMessagingHosts\\tabunuki",
};

pub fn run(init: std.process.Init) !void {
    const arena = init.arena.allocator();
    const helper = try std.process.executablePathAlloc(init.io, arena);
    const chromium = try describe(arena, .{ .path = helper, .allowed_origins = &.{"chrome-extension://" ++ chromium_extension ++ "/"} });
    const firefox = try describe(arena, .{ .path = helper, .allowed_extensions = &.{firefox_addon} });
    switch (builtin.os.tag) {
        .windows => {
            try addToRegistry(init, "host.json", chromium, &registry_keys);
            try addToRegistry(init, "firefox.json", firefox, &.{firefox_registry_key});
        },
        .macos => {
            const support = try std.fs.path.join(arena, &.{ try wire.home(init), "Library", "Application Support" });
            const has_chromium = try addToProfiles(init.io, support, chromium);
            const has_firefox = try addToFirefox(init, &.{try std.fs.path.join(arena, &.{ support, "Firefox" })}, try std.fs.path.join(arena, &.{ support, "Mozilla", "NativeMessagingHosts" }), firefox);
            if (!has_chromium and !has_firefox) stopWithoutBrowser();
        },
        else => {
            const home = try wire.home(init);
            const config = init.environ_map.get("XDG_CONFIG_HOME") orelse try std.fs.path.join(arena, &.{ home, ".config" });
            const legacy = try std.fs.path.join(arena, &.{ home, ".mozilla" });
            const has_chromium = try addToProfiles(init.io, config, chromium);
            const has_firefox = try addToFirefox(init, &.{ legacy, try std.fs.path.join(arena, &.{ config, "mozilla" }) }, try std.fs.path.join(arena, &.{ legacy, "native-messaging-hosts" }), firefox);
            if (!has_chromium and !has_firefox) stopWithoutBrowser();
        },
    }

    const extension = try std.fs.path.resolve(arena, &.{ helper, "..", "..", "share", "tabunuki" });
    const next_steps = try std.fmt.allocPrint(arena,
        \\Now add the extension.
        \\Chromium: open chrome://extensions, turn on Developer mode, click Load unpacked and select {s}
        \\Firefox: open about:debugging#/runtime/this-firefox, click Load Temporary Add-on and select tabunuki-firefox.zip from https://github.com/Z1xus/tabunuki/releases/latest
        \\
    , .{extension});
    try Io.File.stdout().writeStreamingAll(init.io, next_steps);
}

const Host = struct {
    name: []const u8 = "tabunuki",
    description: []const u8 = "Connects agents to this browser",
    path: []const u8,
    type: []const u8 = "stdio",
    allowed_origins: ?[]const []const u8 = null,
    allowed_extensions: ?[]const []const u8 = null,
};

fn describe(arena: std.mem.Allocator, host: Host) ![]const u8 {
    return std.fmt.allocPrint(arena, "{f}\n", .{std.json.fmt(host, .{ .whitespace = .indent_2, .emit_null_optional_fields = false })});
}

fn stopWithoutBrowser() noreturn {
    std.log.err("No supported browser found. Open yours once, then run this again.", .{});
    std.process.exit(1);
}

fn addToRegistry(init: std.process.Init, name: []const u8, manifest: []const u8, keys: []const []const u8) !void {
    const arena = init.arena.allocator();
    const state = try wire.statePath(init, arena);
    try Io.Dir.cwd().createDirPath(init.io, state);
    const path = try std.fs.path.join(arena, &.{ state, name });
    try Io.Dir.cwd().writeFile(init.io, .{ .sub_path = path, .data = manifest });
    for (keys) |key| {
        const added = try std.process.run(arena, init.io, .{ .argv = &.{ "reg", "add", key, "/ve", "/d", path, "/f" } });
        if (added.term != .exited or added.term.exited != 0) return error.RegistryWriteFailed;
    }
}

fn addToFirefox(init: std.process.Init, profiles: []const []const u8, hosts: []const u8, manifest: []const u8) !bool {
    for (profiles) |profile| {
        Io.Dir.cwd().access(init.io, profile, .{}) catch continue;
        try Io.Dir.cwd().createDirPath(init.io, hosts);
        const path = try std.fs.path.join(init.arena.allocator(), &.{ hosts, "tabunuki.json" });
        try Io.Dir.cwd().writeFile(init.io, .{ .sub_path = path, .data = manifest });
        return true;
    }
    return false;
}

fn addToProfiles(io: Io, config_path: []const u8, manifest: []const u8) !bool {
    var config = Io.Dir.cwd().openDir(io, config_path, .{ .iterate = true }) catch return false;
    defer config.close(io);
    var found = false;
    var vendors = config.iterate();
    while (try vendors.next(io)) |vendor| {
        if (vendor.kind != .directory) continue;
        var parent = config.openDir(io, vendor.name, .{ .iterate = true }) catch continue;
        defer parent.close(io);
        if (try addToProfile(io, parent, manifest)) {
            found = true;
            continue;
        }
        var products = parent.iterate();
        while (try products.next(io)) |product| {
            if (product.kind != .directory) continue;
            var profile = parent.openDir(io, product.name, .{}) catch continue;
            defer profile.close(io);
            if (try addToProfile(io, profile, manifest)) found = true;
        }
    }
    return found;
}

fn addToProfile(io: Io, profile: Io.Dir, manifest: []const u8) !bool {
    profile.access(io, "First Run", .{}) catch return false;
    try profile.createDirPath(io, "NativeMessagingHosts");
    try profile.writeFile(io, .{ .sub_path = "NativeMessagingHosts/tabunuki.json", .data = manifest });
    return true;
}
