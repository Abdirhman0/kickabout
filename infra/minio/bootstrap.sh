#!/bin/sh
set -e
mc alias set local http://minio:9000 "$S3_ACCESS_KEY" "$S3_SECRET_KEY"
mc mb --ignore-existing "local/$S3_BUCKET"
# logos and graph artifacts are public-read; clips are served via presigned URLs
mc anonymous set download "local/$S3_BUCKET/logos" || true
mc anonymous set download "local/$S3_BUCKET/graph" || true
echo "bucket $S3_BUCKET ready"
