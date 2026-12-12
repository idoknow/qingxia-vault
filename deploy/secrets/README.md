# 该目录用于存放 KEK 等运行期密钥文件，默认不入库。
# 执行 `make kek` 或 `sh scripts/gen-kek.sh` 生成 qingxia_kek（权限 600）。
# KEK 丢失将导致已加密文件永久无法解密，请离线备份。
