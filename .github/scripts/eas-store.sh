#!/usr/bin/env bash
# Build or submit one store target with EAS, for .github/workflows/store-builds.yml and submit-store-build.yml.
#
#   eas-store.sh build  <target>          eas build --local into $OUT_DIR/<target>.<ext>
#   eas-store.sh submit <target> [file]   ship a built binary (default: $OUT_DIR/<target>.<ext>)
#   eas-store.sh validate <target> [file] App Store validation only (Apple targets)
#
# build writes $OUT_DIR/<target>.json next to the binary (app, platform, profile, version, build number, sha, size), and
# submit records its result there.
#
# Targets map 1:1 to the existing eas.json production profiles.
set -euo pipefail

action=${1:?action}
target=${2:?target}

case "$target" in
  android_phone) app=tv-mobile platform=android profile=production ext=aab ;;
  ios_phone) app=tv-mobile platform=ios profile=production ext=ipa ;;
  android_tv) app=tv-native platform=android profile=production-androidtv ext=aab ;;
  fire_tv) app=tv-native platform=android profile=production-firetv ext=apk ;;
  ipad) app=tv-native platform=ios profile=production ext=ipa ;;
  apple_tv) app=tv-native platform=ios profile=production-tvos ext=ipa ;;
  *) echo "::error::unknown target '$target'"; exit 1 ;;
esac

root=$(git rev-parse --show-toplevel)
file=${3:-${OUT_DIR:?OUT_DIR}/$target.$ext}
summary=${GITHUB_STEP_SUMMARY:-/dev/null}
meta="$(dirname "$file")/$target.json"

# record <key> <value>: set one string field in $meta (created if missing).
record() {
  node -e '
    const fs = require("fs");
    const [path, key, value] = process.argv.slice(1);
    const data = fs.existsSync(path) ? JSON.parse(fs.readFileSync(path, "utf8")) : {};
    data[key] = value;
    fs.writeFileSync(path, JSON.stringify(data, null, 2) + "\n");
  ' "$meta" "$1" "$2"
}

with_asc_key() {
  : "${APPLE_API_KEY_ID:?}" "${APPLE_API_ISSUER_ID:?}" "${APPLE_API_KEY_P8_BASE64:?}"
  local dir="$HOME/.appstoreconnect/private_keys"
  mkdir -p "$dir"
  printf '%s' "$APPLE_API_KEY_P8_BASE64" | base64 --decode > "$dir/AuthKey_$APPLE_API_KEY_ID.p8"
  local status=0
  "$@" --api-key "$APPLE_API_KEY_ID" --api-issuer "$APPLE_API_ISSUER_ID" || status=$?
  rm -f "$dir/AuthKey_$APPLE_API_KEY_ID.p8"
  return $status
}

case "$action" in
  build)
    mkdir -p "$(dirname "$file")"
    log=$(mktemp)
    start=$(date +%s)
    (cd "$root/apps/$app" && eas build --local --non-interactive --platform "$platform" --profile "$profile" --output "$file") 2>&1 | tee "$log"
    minutes=$(( ($(date +%s) - start + 59) / 60 ))
    number=$(grep -oE 'Incremented (versionCode|buildNumber) from [0-9]+ to [0-9]+' "$log" | grep -oE '[0-9]+$' | tail -1 || true)
    size=$(du -h "$file" | cut -f1)
    version=$(node -p 'require(process.argv[1]).expo.version' "$root/apps/$app/app.json")
    record target "$target"
    record app "$app"
    record platform "$platform"
    record profile "$profile"
    record version "$version"
    record buildNumber "${number:-}"
    record sha "$(git -C "$root" rev-parse HEAD)"
    record file "$(basename "$file")"
    record sizeBytes "$(wc -c < "$file" | tr -d ' ')"
    record buildMinutes "$minutes"
    record submit "not requested"
    echo "| $target | $app \`$profile\` | $version (${number:-?}) | $size | ${minutes} min |" >> "$summary"
    ;;

  validate)
    case "$target" in ios_phone | ipad | apple_tv) ;; *) echo "::error::validate is for Apple targets"; exit 1 ;; esac
    with_asc_key xcrun altool --validate-app "$file"
    record validation "App Store Connect validation passed"
    ;;

  submit)
    [ -f "$file" ] || { echo "::error::$file not found"; exit 1; }
    record submit failed
    case "$target" in
      android_phone | android_tv)
        sa="$root/apps/$app/google-play-service-account.json"
        trap 'rm -f "$sa"' EXIT
        printf '%s' "${GOOGLE_PLAY_SERVICE_ACCOUNT_JSON:?}" > "$sa"
        (cd "$root/apps/$app" && eas submit --non-interactive --platform android --profile "$profile" --path "$file")
        record submit "Google Play internal track (draft)"
        echo "Submitted $target to Google Play (internal track, draft)." >> "$summary"
        ;;
      ios_phone)
        (cd "$root/apps/$app" && eas submit --non-interactive --platform ios --profile "$profile" --path "$file")
        record submit "TestFlight (eas submit)"
        echo "Submitted $target to TestFlight." >> "$summary"
        ;;
      ipad | apple_tv)
        # eas submit can't upload tvOS, and tv-native's submit profile has no ascAppId for a non-interactive iPad submit,
        # so both com.airwave.tv targets upload with altool and the App Store Connect API key.
        with_asc_key xcrun altool --upload-package "$file" --wait
        record submit "TestFlight (altool)"
        echo "Uploaded $target to TestFlight." >> "$summary"
        ;;
      fire_tv)
        record submit "manual (Amazon Appstore)"
        echo "::notice::Fire TV has no automated store; upload the APK artifact to the Amazon Appstore by hand."
        ;;
    esac
    ;;

  *) echo "::error::unknown action '$action'"; exit 1 ;;
esac
