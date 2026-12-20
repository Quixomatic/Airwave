// tv-mobile is its own pnpm workspace (see pnpm-workspace.yaml), and shared packages such as @airwave/mpv-player
// are installed as file: copies whose peers resolve to this app's stock react-native, so the stock Expo config is
// all Metro needs.
const { getDefaultConfig } = require("expo/metro-config");

module.exports = getDefaultConfig(__dirname);
