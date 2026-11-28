#!/bin/bash
set -euo pipefail

installer_dir="$(cd "$(dirname "$0")" && pwd)"
fail() { printf '\nОшибка: %s\n' "$1" >&2; exit 1; }
[[ "$(/usr/sbin/sysctl -n hw.optional.arm64 2>/dev/null || true)" == 1 ]] || fail 'Эта сборка поддерживает Mac с Apple Silicon (M1 и новее).'
[[ -f "$installer_dir/app.zip" ]] || fail 'Рядом с установщиком отсутствует файл app.zip.'
if [[ $# -gt 0 ]]; then
  app_dirs=("$1")
  install_dir="$1"
else
  app_dirs=("/Applications" "$HOME/Applications")
  install_dir="/Applications"
  if [[ ! -w "$install_dir" ]]; then
    install_dir="$HOME/Applications"
    /bin/mkdir -p "$install_dir"
  fi
fi
[[ -d "$install_dir" && -w "$install_dir" ]] || fail "Нет прав на запись в $install_dir."
apps=()
for dir in "${app_dirs[@]}"; do
  for name in 'Яндекс Музыка.app' 'Yandex Music.app' 'Яндекс Музыка Liberty.app'; do
    candidate="$dir/$name"
    if [[ -e "$candidate" ]]; then
      [[ -d "$candidate/Contents" && -f "$candidate/Contents/Info.plist" ]] || fail "Неподходящий объект по пути $candidate."
      executable=$(/usr/libexec/PlistBuddy -c 'Print :CFBundleExecutable' "$candidate/Contents/Info.plist" 2>/dev/null || true)
      [[ "$executable" == 'Яндекс Музыка' ]] || fail "Не удалось распознать приложение $candidate."
      [[ -w "$dir" ]] || fail "Нет прав на замену приложения в $dir."
      if /usr/bin/pgrep -f "^$candidate/Contents/MacOS/Яндекс Музыка" >/dev/null; then
        fail 'Закройте Яндекс Музыку и запустите установщик снова.'
      fi
      apps+=("$candidate")
    fi
  done
done
stage=$(/usr/bin/mktemp -d "$install_dir/.liberty-install.XXXXXX")
restore_on_error() {
  status=$?
  if (( status != 0 )); then
    for index in "${!apps[@]}"; do
      if [[ -e "$stage/old-$index.app" && ! -e "${apps[$index]}" ]]; then
        /bin/mv "$stage/old-$index.app" "${apps[$index]}" || printf 'Не удалось восстановить приложение: %s\n' "$stage/old-$index.app" >&2
      fi
    done
  fi
  if (( status == 0 )); then
    /bin/rm -rf "$stage"
  else
    /bin/rm -rf "$stage/Яндекс Музыка Liberty.app"
    /bin/rmdir "$stage" 2>/dev/null || printf 'Временные файлы остались в %s\n' "$stage" >&2
  fi
  exit "$status"
}
trap restore_on_error EXIT
printf 'Подготавливаю Яндекс Музыку Liberty…\n'
/usr/bin/ditto -x -k "$installer_dir/app.zip" "$stage"
new_app="$stage/Яндекс Музыка Liberty.app"
[[ -d "$new_app" ]] || fail 'В архиве не найдено приложение.'
/usr/bin/codesign --verify --deep --strict "$new_app" || fail 'Проверка подписи приложения не прошла.'
/usr/bin/xattr -dr com.apple.quarantine "$new_app" 2>/dev/null || true
for index in "${!apps[@]}"; do
  /bin/mv "${apps[$index]}" "$stage/old-$index.app"
done
/bin/mv "$new_app" "$install_dir/Яндекс Музыка Liberty.app"
printf '\nГотово. Приложение установлено в %s/Яндекс Музыка Liberty.app\n' "$install_dir"
printf 'При первом запуске войдите в аккаунт Яндекса.\n'
