// BedmcpSkin: a server mod for bedmcp's test servers. It gives a player a classic skin from a PNG,
// so videos show the skin the user wants instead of the account's character (whose skin the client
// takes from the Microsoft account: files on the client side do not change it, tested 2026-11-28).
//
//   /bedmcpskin <player> <name> [slim]
// reads skins/<name>.rgba in this mod's folder: raw RGBA bytes of a 64x64 (16384 bytes) or 64x32
// (8192 bytes) skin, which bedmcp decodes from the PNG and writes there. The skin is set on the
// server and sent to every client in a PlayerSkinPacket, the player's
// own one included. It lasts until the player leaves; bedmcp sends it again after a join.
#include <filesystem>
#include <fstream>
#include <iterator>
#include <string>
#include <vector>

#include "ll/api/command/Command.h"
#include "ll/api/command/CommandHandle.h"
#include "ll/api/command/CommandRegistrar.h"
#include "ll/api/command/Optional.h"
#include "ll/api/mod/NativeMod.h"
#include "ll/api/mod/RegisterHelper.h"

#include "mc/deps/core/container/Blob.h"
#include "mc/deps/core/image/Image.h"
#include "mc/deps/core/image/ImageFormat.h"
#include "mc/deps/core/image/ImageUsage.h"
#include "mc/deps/json/Value.h"
#include "mc/network/packet/MobEquipmentPacket.h"
#include "mc/network/packet/MobEquipmentPacketPayload.h"
#include "mc/network/packet/PlayerSkinPacket.h"
#include "mc/world/ContainerID.h"
#include "mc/world/item/ItemStack.h"
#include "mc/network/packet/PlayerSkinPacketPayload.h"
#include "mc/platform/UUID.h"
#include "mc/resources/MinEngineVersion.h"
#include "mc/server/commands/CommandOrigin.h"
#include "mc/server/commands/CommandOutput.h"
#include "mc/server/commands/CommandPermissionLevel.h"
#include "mc/server/commands/CommandSelector.h"
#include "mc/world/actor/player/Player.h"
#include "mc/world/actor/player/SerializedSkinRef.h"

namespace bedmcp_skin {

std::filesystem::path gDir;

struct SkinParams {
    CommandSelector<Player>        player;
    std::string                    name;
    ll::command::Optional<bool>    slim;
};

struct EquipParams {
    CommandSelector<Player> player;
};

namespace {

// Sends a player's held items to every client. A simulated player's off hand set by a command or a
// script never reaches the clients until they rejoin (seen 2026-11-29 on BDS 26.60), nor does its
// main hand until it changes hotbar slot: the packets the game would send for a real player.
void sendHands(Player& pl) {
    int const slot = pl.getSelectedItemSlot();
    MobEquipmentPacket main(MobEquipmentPacketPayload(pl.getRuntimeID(), pl.getSelectedItem(), slot, slot, ContainerID::Inventory));
    main.sendToClients();
    MobEquipmentPacket off(MobEquipmentPacketPayload(pl.getRuntimeID(), pl.getOffhandSlot(), 0, 0, ContainerID::Offhand));
    off.sendToClients();
}

bool readFile(std::filesystem::path const& f, std::vector<unsigned char>& out) {
    std::ifstream in(f, std::ios::binary);
    if (!in) return false;
    out.assign(std::istreambuf_iterator<char>(in), std::istreambuf_iterator<char>());
    return true;
}

bool safeName(std::string const& n) {
    if (n.empty() || n.size() > 64) return false;
    for (char c : n)
        if (!(std::isalnum((unsigned char)c) || c == '_' || c == '-')) return false;
    return true;
}

} // namespace

class Mod {
public:
    static Mod& getInstance() {
        static Mod instance;
        return instance;
    }
    Mod() : mSelf(*ll::mod::NativeMod::current()) {}
    [[nodiscard]] ll::mod::NativeMod& getSelf() const { return mSelf; }

    bool load() { return true; }

    bool enable() {
        gDir = getSelf().getModDir();
        std::error_code ec;
        std::filesystem::create_directories(gDir / "skins", ec);
        auto& cmd = ll::command::CommandRegistrar::getServerInstance().getOrCreateCommand(
            "bedmcpskin",
            "bedmcp: give a player a skin from skins/<name>.rgba",
            CommandPermissionLevel::GameDirectors
        );
        cmd.overload<SkinParams>().required("player").required("name").optional("slim").execute(
            [](CommandOrigin const& origin, CommandOutput& output, SkinParams const& p) {
                if (!safeName(p.name)) {
                    output.error("bad skin name (letters, digits, _ and - only)");
                    return;
                }
                std::vector<unsigned char> raw;
                if (!readFile(gDir / "skins" / (p.name + ".rgba"), raw)) {
                    output.error("no skins/" + p.name + ".rgba in " + gDir.string());
                    return;
                }
                uint32 h = raw.size() == 64 * 64 * 4 ? 64 : raw.size() == 64 * 32 * 4 ? 32 : 0;
                if (!h) {
                    output.error("the skin file must hold 64x64 or 64x32 RGBA bytes, it has " + std::to_string(raw.size()));
                    return;
                }
                bool const slim = p.slim.has_value() && *p.slim;
                mce::Image img(64, h, mce::ImageFormat::RGBA8Unorm, mce::ImageUsage::SRGB);
                img.mImageBytes = mce::Blob(raw.data(), raw.size());
                mce::Image cape;
                std::string const geometry = slim ? "geometry.humanoid.customSlim" : "geometry.humanoid.custom";
                std::string const patch = "{\"geometry\":{\"default\":\"" + geometry + "\"}}";
                std::string const id    = "bedmcp_" + p.name + (slim ? "_slim" : "");
                int count = 0;
                for (Player* pl : p.player.results(origin)) {
                    if (!pl) continue;
                    SerializedSkinRef skin(
                        id, patch, img, (ushort)64, (ushort)h, cape, (ushort)0, (ushort)0, Json::Value(),
                        MinEngineVersion::fromString("1.0.0"), "", "", true, false, false, false, true, false
                    );
                    if (!skin.isValid()) {
                        output.error("the game says the skin is not valid");
                        return;
                    }
                    // updateSkin only sets it on the server (verified 2026-11-28: clients kept the
                    // old one), so the packet a skin change sends goes to every client as well.
                    pl->updateSkin(skin, 0);
                    PlayerSkinPacket pkt;
                    pkt.mUUID                 = pl->getUuid();
                    pkt.mSkin                 = skin;
                    pkt.mLocalizedNewSkinName = p.name;
                    pkt.mLocalizedOldSkinName = "";
                    pkt.sendToClients();
                    ++count;
                }
                if (!count) {
                    output.error("no player matched");
                    return;
                }
                output.success("skin " + p.name + (slim ? " (slim)" : "") + " set on " + std::to_string(count) + " player(s)");
            }
        );
        auto& equip = ll::command::CommandRegistrar::getServerInstance().getOrCreateCommand(
            "bedmcpequip",
            "bedmcp: send a player's held items (main and off hand) to every client",
            CommandPermissionLevel::GameDirectors
        );
        equip.overload<EquipParams>().required("player").execute(
            [](CommandOrigin const& origin, CommandOutput& output, EquipParams const& p) {
                int count = 0;
                for (Player* pl : p.player.results(origin)) {
                    if (!pl) continue;
                    sendHands(*pl);
                    ++count;
                }
                if (!count) {
                    output.error("no player matched");
                    return;
                }
                output.success("held items of " + std::to_string(count) + " player(s) sent to the clients");
            }
        );
        getSelf().getLogger().info("BedmcpSkin ready: /bedmcpskin <player> <name> [slim], /bedmcpequip <player>, skins in {}", (gDir / "skins").string());
        return true;
    }

    bool disable() { return true; }

private:
    ll::mod::NativeMod& mSelf;
};

} // namespace bedmcp_skin

LL_REGISTER_MOD(bedmcp_skin::Mod, bedmcp_skin::Mod::getInstance());
