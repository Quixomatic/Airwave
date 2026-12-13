// Build-variant switch on top of app.json. AIRWAVE_RN_PREBUILT=1 uses react-native-tvos's prebuilt
// React Native core instead of compiling it from source (the preview-tvos-prebuilt profile).
module.exports = ({ config }) => {
  if (process.env.AIRWAVE_RN_PREBUILT !== "1") return config;
  return {
    ...config,
    plugins: config.plugins.map((plugin) =>
      Array.isArray(plugin) && plugin[0] === "expo-build-properties"
        ? [plugin[0], { ...plugin[1], ios: { ...plugin[1].ios, buildReactNativeFromSource: false } }]
        : plugin,
    ),
  };
};
