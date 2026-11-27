#!/bin/bash
# Build the Hanzi Lens fork's Apple Silicon DMG and publish it as a GitHub release on
# zollans/nuviodesktop-hanzi-lens, where the app's in-app updater picks it up.
#   scripts/hanzi-release.sh            release, unless nothing changed since the last release
#   scripts/hanzi-release.sh --force    release even if nothing changed
#   scripts/hanzi-release.sh --dry-run  print the version it would release and stop
# Needs: the hanzi-lens branch checked out and clean, local.properties with the NUVIO_SUPABASE_*
# values (without them the app cannot sign in or sync), the arm64 mpv runtime, a JDK 17+ and gh.
set -euo pipefail
cd "$(dirname "$0")/.."

REPO=zollans/nuviodesktop-hanzi-lens
REMOTE=hanzi
BRANCH=hanzi-lens
UPSTREAM=origin/Dev

force=false dry=false
for arg in "$@"; do
  case "$arg" in
    --force) force=true ;;
    --dry-run) dry=true ;;
    *) echo "usage: $0 [--force] [--dry-run]" >&2; exit 2 ;;
  esac
done

[[ "$(git branch --show-current)" == "$BRANCH" ]] || { echo "error: not on $BRANCH" >&2; exit 2; }
git diff --quiet && git diff --cached --quiet || { echo "error: uncommitted changes" >&2; exit 2; }
grep -q '^NUVIO_SUPABASE_ANON_KEY=..' local.properties 2>/dev/null \
  || { echo "error: local.properties has no NUVIO_SUPABASE_ANON_KEY; the app could not sign in" >&2; exit 2; }
if [[ -z "${JAVA_HOME:-}" ]]; then
  brew_jdk=/opt/homebrew/opt/openjdk@21/libexec/openjdk.jdk/Contents/Home
  if [[ -x "$brew_jdk/bin/jpackage" ]]; then export JAVA_HOME="$brew_jdk"; else export JAVA_HOME="$(/usr/libexec/java_home)"; fi
fi

git fetch --quiet --tags "$REMOTE"
last_tag=$(gh release list --repo "$REPO" --limit 1 --exclude-drafts --json tagName --jq '.[0].tagName // empty')
if [[ -n "$last_tag" ]] && ! $force \
  && git diff --quiet "$last_tag" HEAD -- . ':(exclude)hanzi-release.properties'; then
  echo "STATUS: nothing new since $last_tag"
  exit 0
fi

base=$(sed -n 's/^VERSION_NAME=//p' composeApp/Configuration/DesktopVersion.properties | tr -d '[:space:]')
[[ -n "$base" ]] || { echo "error: VERSION_NAME not found in composeApp/Configuration/DesktopVersion.properties" >&2; exit 2; }
if [[ "$base" == *-* ]]; then sep=.; else sep=-; fi
n=1
while gh release view "v$base${sep}hanzi.$n" --repo "$REPO" >/dev/null 2>&1; do n=$((n + 1)); done
version="$base${sep}hanzi.$n"
echo "Releasing $version (last release: ${last_tag:-none})"
$dry && exit 0

current=$(sed -n 's/^HANZI_REVISION=//p' hanzi-release.properties)
if [[ "$current" != "$n" ]]; then
  sed -i '' "s/^HANZI_REVISION=.*/HANZI_REVISION=$n/" hanzi-release.properties
  git commit --quiet -m "Hanzi Lens release $version" hanzi-release.properties
fi

./gradlew :composeApp:packageReleaseDmg --console=plain \
  --no-configuration-cache -Pcompose.desktop.packaging.checkJdkVendor=false -Pnuvio.macos.arch=arm64
dmg=$(ls composeApp/build/compose/release-dmgs/*-"$version".dmg 2>/dev/null | head -1)
[[ -n "$dmg" ]] || { echo "error: no DMG for $version in composeApp/build/compose/release-dmgs" >&2; exit 1; }

git push --quiet "$REMOTE" "$BRANCH"
upstream_base=$(git merge-base HEAD "$UPSTREAM")
notes="Nuvio for Mac with Hanzi Lens (pinyin, English line and word lookup on Chinese subtitles). Apple Silicon only.

Based on NuvioMedia/NuvioDesktop \`${UPSTREAM#origin/}\` at $(git rev-parse --short "$upstream_base") (upstream version $base). Fork commit $(git rev-parse --short HEAD).

To install, quit the app, open the DMG and drag Nuvio Hanzi Lens to Applications, replacing the old copy. The build is ad hoc signed: the in-app updater's download opens directly, but a copy downloaded in a browser needs System Settings → Privacy & Security → Open Anyway the first time."
prerelease=()
[[ "$base" == *-* ]] && prerelease=(--prerelease)
gh release create "v$version" "$dmg" --repo "$REPO" --target "$(git rev-parse HEAD)" \
  --title "Nuvio Hanzi Lens for Mac $version" --notes "$notes" ${prerelease[@]+"${prerelease[@]}"}
git fetch --quiet --tags "$REMOTE"
echo "STATUS: released v$version ($dmg)"
