# Poste synchroniseur MMTE / GUCE : connexion VPN automatique, réveil du PC, lancement de Chrome.
# Les identifiants VPN sont chiffrés par Windows (DPAPI) : seul votre compte Windows, sur ce PC, peut les relire.
$ErrorActionPreference = "Stop"
$dir = Join-Path $env:LOCALAPPDATA "BeninControlSynchro"
New-Item -ItemType Directory -Force -Path $dir | Out-Null
Copy-Item (Join-Path $PSScriptRoot "vpn-connexion.ps1") $dir -Force

Write-Host "1/4  Client VPN Cisco" -ForegroundColor Cyan
$cands = @("${env:ProgramFiles(x86)}\Cisco\Cisco Secure Client\vpncli.exe", "${env:ProgramFiles(x86)}\Cisco\Cisco AnyConnect Secure Mobility Client\vpncli.exe",
           "$env:ProgramFiles\Cisco\Cisco Secure Client\vpncli.exe", "$env:ProgramFiles\Cisco\Cisco AnyConnect Secure Mobility Client\vpncli.exe")
$cli = $cands | Where-Object { Test-Path $_ } | Select-Object -First 1
if (-not $cli) { Write-Host "Client Cisco introuvable aux emplacements habituels."; $cli = Read-Host "Chemin complet de vpncli.exe" }
Write-Host "   $cli"
# valeurs proposées : celles mémorisées par le client Cisco, sinon celles de Bénin Control
$def = "vpn.benincontrol.com"; $defG = "COLLABORATEUR_BC_PROFIL"; $defU = ""
$prefs = Get-ChildItem (Join-Path $env:LOCALAPPDATA "Cisco") -Recurse -Filter "preferences.xml" -ErrorAction SilentlyContinue | Select-Object -First 1
if ($prefs) { try { $x = ([xml](Get-Content $prefs.FullName -Raw)).AnyConnectPreferences
  if ($x.DefaultHostName) { $def = $x.DefaultHostName }; if ($x.DefaultGroup) { $defG = $x.DefaultGroup }; if ($x.DefaultUser) { $defU = $x.DefaultUser } } catch { } }
Write-Host "   (Entrée = garder la valeur proposée entre crochets)"
$h = Read-Host "   Adresse du VPN [$def]"; if (-not $h) { $h = $def }
$g = Read-Host "   Groupe [$defG]"; if (-not $g) { $g = $defG }
$u = Read-Host "   Identifiant VPN [$defU]"; if (-not $u) { $u = $defU }
$p = Read-Host "   Mot de passe VPN" -AsSecureString
@{ cli = $cli; host = $h; groupe = $g; user = $u; pass = (ConvertFrom-SecureString $p) } | ConvertTo-Json | Set-Content (Join-Path $dir "vpn.json") -Encoding UTF8

Write-Host "2/4  Tâches planifiées" -ForegroundColor Cyan
$chrome = @("$env:ProgramFiles\Google\Chrome\Application\chrome.exe", "${env:ProgramFiles(x86)}\Google\Chrome\Application\chrome.exe", "$env:LOCALAPPDATA\Google\Chrome\Application\chrome.exe") | Where-Object { Test-Path $_ } | Select-Object -First 1
if (-not $chrome) { $chrome = Read-Host "   Chemin complet de chrome.exe" }
$set = New-ScheduledTaskSettingsSet -WakeToRun -StartWhenAvailable -MultipleInstances IgnoreNew -AllowStartIfOnBatteries -DontStopIfGoingOnBatteries -ExecutionTimeLimit (New-TimeSpan -Minutes 10)
$vpnAction = New-ScheduledTaskAction -Execute "powershell.exe" -Argument "-NoProfile -WindowStyle Hidden -ExecutionPolicy Bypass -File `"$dir\vpn-connexion.ps1`""
# uniquement avant les synchronisations (et un second essai 15 min après) : jamais pendant que vous utilisez le VPN vous-même
Register-ScheduledTask -TaskName "BC Synchro - VPN" -Description "Connecte le VPN Cisco avant les synchronisations MMTE de 5 h et 14 h" -Action $vpnAction `
  -Trigger @((New-ScheduledTaskTrigger -Daily -At "04:40"), (New-ScheduledTaskTrigger -Daily -At "04:55"), (New-ScheduledTaskTrigger -Daily -At "13:40"), (New-ScheduledTaskTrigger -Daily -At "13:55")) -Settings $set -Force | Out-Null
$chromeAction = New-ScheduledTaskAction -Execute $chrome -Argument "--no-startup-window"
try {
  Register-ScheduledTask -TaskName "BC Synchro - Chrome" -Description "Lance Chrome (sans fenêtre) pour l'extension de synchronisation MMTE / GUCE" -Action $chromeAction `
    -Trigger @((New-ScheduledTaskTrigger -Daily -At "04:50"), (New-ScheduledTaskTrigger -Daily -At "13:50"), (New-ScheduledTaskTrigger -AtLogOn -User $env:USERNAME)) -Settings $set -Force | Out-Null
} catch {
  # sans droits administrateur, le déclencheur « à l'ouverture de session » peut être refusé : Chrome est alors ajouté au dossier Démarrage
  Register-ScheduledTask -TaskName "BC Synchro - Chrome" -Description "Lance Chrome (sans fenêtre) pour l'extension de synchronisation MMTE / GUCE" -Action $chromeAction `
    -Trigger @((New-ScheduledTaskTrigger -Daily -At "04:50"), (New-ScheduledTaskTrigger -Daily -At "13:50")) -Settings $set -Force | Out-Null
  $lnk = (New-Object -ComObject WScript.Shell).CreateShortcut((Join-Path ([Environment]::GetFolderPath("Startup")) "Chrome (synchro MMTE).lnk"))
  $lnk.TargetPath = $chrome; $lnk.Arguments = "--no-startup-window"; $lnk.Save()
}
Write-Host "   « BC Synchro - VPN » (4 h 40 et 4 h 55, 13 h 40 et 13 h 55, seulement si le VPN n'est pas déjà connecté) et « BC Synchro - Chrome » (4 h 50, 13 h 50, à l'ouverture de session)"

Write-Host "3/4  Alimentation" -ForegroundColor Cyan
$r = Read-Host "   Sur secteur : ne jamais mettre en veille et ne rien faire quand on rabat l'écran ? (O/N)"
try {
  powercfg /setacvalueindex SCHEME_CURRENT SUB_SLEEP BD3B718A-0680-4D9D-8AB2-E1D2B4AC806D 1 | Out-Null   # minuteries de réveil autorisées
  if ($r -match '^[oOyY]') { powercfg /change standby-timeout-ac 0 | Out-Null; powercfg /setacvalueindex SCHEME_CURRENT SUB_BUTTONS LIDACTION 0 | Out-Null }
  powercfg /setactive SCHEME_CURRENT | Out-Null
  Write-Host "   Réglages d'alimentation appliqués."
} catch { Write-Host "   Réglages d'alimentation non appliqués (droits administrateur ?) : faites-le dans Paramètres > Système > Alimentation." -ForegroundColor Yellow }

Write-Host "4/4  Test de la connexion VPN" -ForegroundColor Cyan
& (Join-Path $dir "vpn-connexion.ps1") -Afficher
Write-Host ""
Write-Host "Terminé. Dans Chrome : Paramètres > Système > activez « Continuer à exécuter les applications en arrière-plan après la fermeture de Google Chrome »." -ForegroundColor Green
Write-Host "Puis, dans l'application : écran « Synchronisation MMTE / GUCE » > « Faire de ce poste le poste synchroniseur », et renseignez vos identifiants MMTE et GUCE dans les réglages de l'extension."
