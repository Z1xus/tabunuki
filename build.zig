const std = @import("std");

pub fn build(b: *std.Build) void {
    const helper = b.addExecutable(.{
        .name = "tabunuki",
        .root_module = b.createModule(.{
            .root_source_file = b.path("src/main.zig"),
            .target = b.standardTargetOptions(.{}),
            .optimize = .ReleaseSafe,
            .strip = true,
        }),
    });
    helper.root_module.addAnonymousImport("manifest", .{ .root_source_file = b.path("chrome/manifest.json") });
    b.installArtifact(helper);
    for ([_][]const u8{ "extension", "chrome" }) |folder| {
        b.installDirectory(.{ .source_dir = b.path(folder), .install_dir = .prefix, .install_subdir = "share/tabunuki" });
    }
}
