const { withAndroidManifest } = require("expo/config-plugins");

/**
 * Android picture in picture for the main activity: allow it, and handle the size changes entering and leaving it
 * causes in place (without these config changes the activity would be recreated, restarting playback).
 */
module.exports = function withPictureInPicture(config) {
  return withAndroidManifest(config, (config) => {
    const app = config.modResults.manifest.application?.[0];
    const main = app?.activity?.find((a) => a.$["android:name"] === ".MainActivity");
    if (!main) throw new Error("[with-picture-in-picture] MainActivity not found in AndroidManifest.xml");
    main.$["android:supportsPictureInPicture"] = "true";
    main.$["android:resizeableActivity"] = "true";
    const changes = new Set((main.$["android:configChanges"] ?? "").split("|").filter(Boolean));
    for (const c of ["screenSize", "smallestScreenSize", "screenLayout", "orientation"]) changes.add(c);
    main.$["android:configChanges"] = [...changes].join("|");
    return config;
  });
};
