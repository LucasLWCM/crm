#!/usr/bin/env bash
# Todo dia às 3h do salão (4h no relógio do servidor). Servidor desligado na hora? Faz ao ligar.
set -euo pipefail
cat > /etc/systemd/system/backup-crm.service <<'S'
[Unit]
Description=Backup diario do CRM
After=docker.service
[Service]
Type=oneshot
ExecStart=/opt/banco/backup_diario.sh
TimeoutStartSec=1800
S
cat > /etc/systemd/system/backup-crm.timer <<'S'
[Unit]
Description=Backup diario do CRM
[Timer]
OnCalendar=*-*-* 03:00:00 America/Campo_Grande
Persistent=true
[Install]
WantedBy=timers.target
S
systemctl daemon-reload
systemctl enable --now backup-crm.timer
systemctl list-timers backup-crm.timer --no-pager | head -2
