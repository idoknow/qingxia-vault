#!/usr/bin/env sh
# 生成 32 字节 KEK（64 位 hex），写入 deploy/secrets/qingxia_kek
set -eu
ROOT_DIR="$(CDPATH= cd -- "$(dirname -- "$0")/.." && pwd)"
SECRET_DIR="$ROOT_DIR/deploy/secrets"
mkdir -p "$SECRET_DIR"
FILE="$SECRET_DIR/qingxia_kek"
if [ -f "$FILE" ]; then
  echo "已存在 $FILE，未覆盖。"
  exit 0
fi
if command -v openssl >/dev/null 2>&1; then
  openssl rand -hex 32 > "$FILE"
else
  head -c 32 /dev/urandom | od -An -tx1 | tr -d ' \n' > "$FILE"
fi
chmod 600 "$FILE"
echo "已生成 $FILE（权限 600）。请妥善离线备份：KEK 丢失将导致已加密文件无法解密。"
