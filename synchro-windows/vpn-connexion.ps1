# Connecte le VPN Cisco s'il ne l'est pas. Questions de vpncli (Cisco Secure Client 5.1, en français) relevées le 29/11/2026 :
# « Groupe : [COLLABORATEUR_BC_PROFIL] », « Username = [vpn.nloka] », « Mot de passe : », puis la bannière « accept? [y/n]: »,
# et l'état « state: Connecté » / « state: Déconnecté ».
# Ne garde jamais la main sur le client Cisco : chaque commande est arrêtée au bout d'un délai, et l'interface Cisco est toujours relancée.
param([switch]$Afficher)
$dir = Join-Path $env:LOCALAPPDATA "BeninControlSynchro"
$log = Join-Path $dir "vpn.log"
function Journal($t) { $l = "$(Get-Date -Format 'yyyy-MM-dd HH:mm:ss') $t"; Add-Content $log $l -Encoding UTF8; if ($Afficher) { Write-Host "   $t" } }
$c = Get-Content (Join-Path $dir "vpn.json") -Raw | ConvertFrom-Json

function Lancer-Cli([string]$arguments, [string]$entree, [int]$delaiMs) {
  $psi = New-Object System.Diagnostics.ProcessStartInfo
  $psi.FileName = $c.cli; $psi.Arguments = $arguments; $psi.UseShellExecute = $false; $psi.CreateNoWindow = $true
  $psi.RedirectStandardInput = $true; $psi.RedirectStandardOutput = $true; $psi.RedirectStandardError = $true
  $p = [System.Diagnostics.Process]::Start($psi)
  $sortie = $p.StandardOutput.ReadToEndAsync()
  if ($entree) { $p.StandardInput.Write($entree) }
  $p.StandardInput.Close()
  if (-not $p.WaitForExit($delaiMs)) { try { $p.Kill() } catch { }; Journal "Commande Cisco arrêtée : pas de réponse en $([int]($delaiMs / 1000)) s." }
  try { return $sortie.Result } catch { return "" }
}
function Arreter-Cli { Get-Process -Name "vpncli" -ErrorAction SilentlyContinue | Stop-Process -Force -ErrorAction SilentlyContinue }
function Chemin-Interface {
  foreach ($x in @((Join-Path (Split-Path $c.cli) "UI\csc_ui.exe"), (Join-Path (Split-Path $c.cli) "vpnui.exe"))) { if (Test-Path $x) { return $x } }
  return $null
}

Arreter-Cli   # une commande restée bloquée d'un passage précédent
$etat = Lancer-Cli "state" "" 20000
if ($etat -match "(state|[ée]tat)\s*:\s*(Connected|Connect[ée])") { if ($Afficher) { Write-Host "   VPN déjà connecté." }; exit 0 }

$ui = Get-Process -Name "csc_ui", "vpnui" -ErrorAction SilentlyContinue
$uiPath = ($ui | Select-Object -First 1).Path
if (-not $uiPath) { $uiPath = Chemin-Interface }
$ok = $false
try {
  # l'interface Cisco empêche la connexion en ligne de commande : elle est fermée le temps de la connexion
  $ui | Stop-Process -Force -ErrorAction SilentlyContinue
  Start-Sleep -Seconds 2
  $pw = [Runtime.InteropServices.Marshal]::PtrToStringAuto([Runtime.InteropServices.Marshal]::SecureStringToBSTR((ConvertTo-SecureString $c.pass)))
  $lignes = @("connect $($c.host)")
  if ($c.groupe) { $lignes += $c.groupe }
  $lignes += @($c.user, $pw, "y", "exit")
  $out = Lancer-Cli "-s" (($lignes -join "`r`n") + "`r`n") 90000
  $pw = $null
  # la connexion prend 20 à 40 s (vérifications et mises à jour Cisco) : l'état est relu jusqu'à 90 s
  for ($i = 0; $i -lt 18 -and -not $ok; $i++) { Start-Sleep -Seconds 5; $ok = (Lancer-Cli "state" "" 20000) -match "(state|[ée]tat)\s*:\s*(Connected|Connect[ée])" }
}
finally {
  Arreter-Cli
  # l'interface Cisco est toujours relancée, une fois la commande Cisco complètement fermée (sinon elle se referme aussitôt)
  for ($i = 0; $i -lt 10 -and (Get-Process -Name "vpncli" -ErrorAction SilentlyContinue); $i++) { Start-Sleep -Seconds 1 }
  Start-Sleep -Seconds 3
  if ($uiPath) {
    for ($essai = 0; $essai -lt 3 -and -not (Get-Process -Name "csc_ui", "vpnui" -ErrorAction SilentlyContinue); $essai++) {
      if ($essai -eq 0) { Start-Process -FilePath $uiPath -WorkingDirectory (Split-Path $uiPath) -ErrorAction SilentlyContinue }
      else { Start-Process -FilePath "explorer.exe" -ArgumentList "`"$uiPath`"" -ErrorAction SilentlyContinue }   # lancé comme depuis le menu Démarrer
      Start-Sleep -Seconds 5
    }
    if (-not (Get-Process -Name "csc_ui", "vpnui" -ErrorAction SilentlyContinue)) { Journal "Interface Cisco non relancée : ouvrez Cisco Secure Client depuis le menu Démarrer (le VPN fonctionne sans elle)." }
  }
}
if ($ok) { Journal "VPN connecté." }
else { Journal ("Échec de la connexion VPN : " + ((($out -split "`n") | Where-Object { $_ -match '\S' -and $_ -notmatch 'assword' } | Select-Object -Last 4) -join ' | ')); exit 1 }
