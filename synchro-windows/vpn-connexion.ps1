# Connecte le VPN Cisco s'il ne l'est pas (identifiant, mot de passe, puis acceptation du message d'accueil).
param([switch]$Afficher)
$dir = Join-Path $env:LOCALAPPDATA "BeninControlSynchro"
$log = Join-Path $dir "vpn.log"
function Journal($t) { $l = "$(Get-Date -Format 'yyyy-MM-dd HH:mm:ss') $t"; Add-Content $log $l -Encoding UTF8; if ($Afficher) { Write-Host "   $t" } }
$c = Get-Content (Join-Path $dir "vpn.json") -Raw | ConvertFrom-Json
$etat = (& $c.cli state 2>&1 | Out-String)
if ($etat -match "state: Connected") { if ($Afficher) { Write-Host "   VPN déjà connecté." }; exit 0 }
$pw = [Runtime.InteropServices.Marshal]::PtrToStringAuto([Runtime.InteropServices.Marshal]::SecureStringToBSTR((ConvertTo-SecureString $c.pass)))
# l'interface graphique Cisco empêche la connexion en ligne de commande : elle est fermée puis relancée
$ui = Get-Process -Name "vpnui", "csc_ui" -ErrorAction SilentlyContinue
$uiPath = ($ui | Select-Object -First 1).Path
$ui | Stop-Process -Force -ErrorAction SilentlyContinue
Start-Sleep -Seconds 2
$lignes = @("connect $($c.host)")
if ($c.groupe) { $lignes += $c.groupe }
$lignes += @($c.user, $pw, "y", "exit")
$out = ($lignes -join "`r`n") + "`r`n" | & $c.cli -s 2>&1 | Out-String
$pw = $null
if ($uiPath) { Start-Process $uiPath -ErrorAction SilentlyContinue }
$etat = (& $c.cli state 2>&1 | Out-String)
if ($etat -match "state: Connected") { Journal "VPN connecté." }
else { Journal ("Échec de la connexion VPN : " + ((($out -split "`n") | Where-Object { $_ -match '\S' } | Select-Object -Last 4) -join ' | ')) ; exit 1 }
