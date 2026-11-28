add_rules("mode.debug", "mode.release")

add_repositories("levimc-repo https://github.com/LiteLDev/xmake-repo.git")

-- BedmcpSkin: a server mod for bedmcp's test servers. It gives a player a skin from a PNG
-- (the /bedmcpskin command), so videos show the skin the user wants instead of the account's.
add_requires("levilamina 26.60.7", {configs = {target_type = "server"}})
add_requires("levibuildscript")

if not has_config("vs_runtime") then
    set_runtimes("MD")
end

target("BedmcpSkin")
    add_rules("@levibuildscript/linkrule")
    after_build(function (target)
        local out = path.join(os.projectdir(), "bin", "BedmcpSkin")
        os.mkdir(out)
        os.cp(target:targetfile(), out)
        io.writefile(path.join(out, "manifest.json"), [[{
    "name": "BedmcpSkin",
    "entry": "BedmcpSkin.dll",
    "version": "0.1.0",
    "type": "native",
    "platform": "server"
}
]])
    end)
    set_kind("shared")
    set_languages("c++20")
    set_toolchains("clang-cl")
    set_symbols("debug")
    add_shflags("/PDBALTPATH:%_PDB%", {force = true})
    set_exceptions("none")
    add_defines("NOMINMAX", "UNICODE", "WIN32_LEAN_AND_MEAN", "_HAS_CXX23=1")
    add_cxflags("/utf-8", "/W4", "/EHa")
    add_cxflags("/EHs", {tools = {"clang_cl"}})
    add_cxflags(
        "-Wno-microsoft-cast",
        "-Wno-invalid-offsetof",
        "-Wno-c++2b-extensions",
        "-Wno-microsoft-include",
        "-Wno-overloaded-virtual",
        "-Wno-ignored-qualifiers",
        "-Wno-missing-field-initializers",
        "-Wno-potentially-evaluated-expression",
        "-Wno-pragma-system-header-outside-header",
        {tools = {"clang_cl"}}
    )
    add_packages("levilamina")
    add_includedirs("src")
    add_files("src/**.cpp")
