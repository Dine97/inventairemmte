# Retire tout ce que l'installation du poste synchroniseur a ajouté (tâches, identifiants VPN chiffrés, raccourci Chrome)
foreach ($t in "BC Synchro - VPN", "BC Synchro - Chrome") {
  if (Get-ScheduledTask -TaskName $t -ErrorAction SilentlyContinue) { Unregister-ScheduledTask -TaskName $t -Confirm:$false; Write-Host "Tâche « $t » supprimée." }
}
$dir = Join-Path $env:LOCALAPPDATA "BeninControlSynchro"
if (Test-Path $dir) { Remove-Item $dir -Recurse -Force; Write-Host "Identifiants VPN chiffrés et journal supprimés." }
$lnk = Join-Path ([Environment]::GetFolderPath("Startup")) "Chrome (synchro MMTE).lnk"
if (Test-Path $lnk) { Remove-Item $lnk -Force; Write-Host "Raccourci de démarrage de Chrome supprimé." }
$r = Read-Host "Remettre la mise en veille après 30 min sur secteur et la mise en veille à la fermeture de l'écran ? (O/N)"
if ($r -match '^[oOyY]') { powercfg /change standby-timeout-ac 30 | Out-Null; powercfg /setacvalueindex SCHEME_CURRENT SUB_BUTTONS LIDACTION 1 | Out-Null; powercfg /setactive SCHEME_CURRENT | Out-Null; Write-Host "Alimentation remise par défaut." }
Write-Host ""
Write-Host "Terminé. Pour arrêter aussi les lectures de l'extension : réglages de l'extension, décochez « Synchronisation automatique activée »." -ForegroundColor Green
