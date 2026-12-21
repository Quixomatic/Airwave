#!/usr/bin/env bash
# Build or submit one store target with EAS, for .github/workflows/store-builds.yml and submit-store-build.yml.
#
#   eas-store.sh build  <target>          eas build --local into $OUT_DIR/<target>.<ext>
#   eas-store.sh submit <target> [file]   ship a built binary (default: $OUT_DIR/<target>.<ext>)
#   eas-store.sh validate <target> [file] App Store validation only (Apple targets)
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
    echo "| $target | $app \`$profile\` | ${number:-?} | $size | ${minutes} min |" >> "$summary"
    ;;

  validate)
    case "$target" in ios_phone | ipad | apple_tv) ;; *) echo "::error::validate is for Apple targets"; exit 1 ;; esac
    with_asc_key xcrun altool --validate-app "$file"
    ;;

  submit)
    [ -f "$file" ] || { echo "::error::$file not found"; exit 1; }
    case "$target" in
      android_phone | android_tv)
        sa="$root/apps/$app/google-play-service-account.json"
        trap 'rm -f "$sa"' EXIT
        printf '%s' "${GOOGLE_PLAY_SERVICE_ACCOUNT_JSON:?}" > "$sa"
        (cd "$root/apps/$app" && eas submit --non-interactive --platform android --profile "$profile" --path "$file")
        echo "Submitted $target to Google Play (internal track, draft)." >> "$summary"
        ;;
      ios_phone)
        (cd "$root/apps/$app" && eas submit --non-interactive --platform ios --profile "$profile" --path "$file")
        echo "Submitted $target to TestFlight." >> "$summary"
        ;;
      ipad | apple_tv)
        # eas submit can't upload tvOS, and tv-native's submit profile has no ascAppId for a non-interactive iPad submit,
        # so both com.airwave.tv targets upload with altool and the App Store Connect API key.
        with_asc_key xcrun altool --upload-package "$file" --wait
        echo "Uploaded $target to TestFlight." >> "$summary"
        ;;
      fire_tv)
        echo "::notice::Fire TV has no automated store; upload the APK artifact to the Amazon Appstore by hand."
        ;;
    esac
    ;;

  *) echo "::error::unknown action '$action'"; exit 1 ;;
esac
