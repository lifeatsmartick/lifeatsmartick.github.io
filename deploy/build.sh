#!/usr/bin/env bash
# Menyiapkan file yang di-upload ke server.
#   dist/site    isi situs (tanpa README, kode Apps Script, dan folder deploy)
#   dist/public  gerbang login untuk cPanel (gate.php + .htaccess), di-upload ke public_html
set -euo pipefail
cd "$(dirname "$0")/.."
out="${1:-dist}"
rm -rf "$out"
mkdir -p "$out/site" "$out/public"

# hanya file yang ada di git (tidak ikut file lokal yang belum di-commit)
git ls-files -z \
  | grep -zv -e '^\.github/' -e '^deploy/' -e '\.gs$' -e '\.md$' -e '^\.gitignore$' \
  | tar --null -T - -cf - | tar -xf - -C "$out/site"

# tanggal update otomatis di footer sidebar
bulan=(Jan Feb Mar Apr Mei Jun Jul Agu Sep Okt Nov Des)
tgl="$(TZ=Asia/Jakarta date +%-d) ${bulan[$((10#$(TZ=Asia/Jakarta date +%m) - 1))]} $(TZ=Asia/Jakarta date +%Y)"
sed -i "s|<!-- build-date -->|Diperbarui $tgl|" "$out/site/index.html"

cp deploy/cpanel/gate.php deploy/cpanel/.htaccess "$out/public/"
echo "Siap: $(find "$out/site" -type f | wc -l) file situs, tanggal $tgl"
