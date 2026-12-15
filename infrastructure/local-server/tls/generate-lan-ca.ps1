# Smart Restaurant OS — Windows Host Local Root CA & LAN TLS Generator
param(
  [string]$LanIp = "192.168.10.50",
  [string]$LocalDomain = "main.restaurant.local",
  [string]$OutDir = "C:\ProgramData\SmartRestaurantOS\tls"
)

$ErrorActionPreference = "Stop"
New-Item -ItemType Directory -Force -Path "$OutDir\private", "$OutDir\public" | Out-Null

$rootSubject = "CN=Smart Restaurant OS Local Root CA, O=Smart Restaurant OS"
$caCert = New-SelfSignedCertificate `
  -Subject $rootSubject `
  -CertStoreLocation "Cert:\LocalMachine\My" `
  -KeyExportPolicy NonExportable `
  -KeyUsage CertSign, CRLSign `
  -KeyLength 4096 `
  -HashAlgorithm SHA256 `
  -NotAfter (Get-Date).AddYears(10) `
  -TextExtension @("2.5.29.19={text}CA=TRUE&pathlength=0")

Export-Certificate -Cert $caCert -FilePath "$OutDir\public\root-ca.crt" | Out-Null

$serverCert = New-SelfSignedCertificate `
  -DnsName $LocalDomain, "restaurant.local", "pos.restaurant.local", "kds.restaurant.local", "localhost", $LanIp `
  -Signer $caCert `
  -CertStoreLocation "Cert:\LocalMachine\My" `
  -KeyLength 2048 `
  -HashAlgorithm SHA256 `
  -NotAfter (Get-Date).AddDays(825)

Write-Host "Provisioned Windows LAN Root CA and server certificate for $LocalDomain ($LanIp)."
Write-Host "Install $OutDir\public\root-ca.crt into Trusted Root Certification Authorities on LAN devices."
