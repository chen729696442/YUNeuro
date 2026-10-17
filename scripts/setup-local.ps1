# PowerShell 7, Windows x64. Installs only inside .local; no Windows service or global PATH changes.
[CmdletBinding()]
param([switch]$SkipDownloads, [string]$MysqlAsciiAlias='')
. (Join-Path $PSScriptRoot 'local-common.ps1')
if (!$IsWindows -or ![Environment]::Is64BitOperatingSystem) { throw 'This helper supports Windows x64 with PowerShell 7.' }
New-Item -ItemType Directory -Force -Path $ToolRoot | Out-Null

$packages = @(
    @{ name='Temurin JDK 21'; archive='jdk.zip'; binary=(Join-Path $JavaHomePath 'bin/java.exe'); algorithm='SHA256';
       hash='f9d6e191ab098c0d416e7d588a24420a8621cd2f4720dab2459b8b7b2d2d8b4e';
       url='https://github.com/adoptium/temurin21-binaries/releases/download/jdk-21.0.12.1%2B1/OpenJDK21U-jdk_x64_windows_hotspot_21.0.12.1_1.zip' },
    @{ name='Apache Maven 3.9.16'; archive='maven.zip'; binary=$MavenPath; algorithm='SHA512';
       hash='ed41650d42485cfc243fad22158caf9cbb5dc408ce7a09ddb94dd42a019de929ca43065bfa450612cf12bf78b5cafa3884b96c090de326ff590448c933454af3';
       url='https://archive.apache.org/dist/maven/maven-3/3.9.16/binaries/apache-maven-3.9.16-bin.zip' },
    @{ name='MySQL Community 8.4.11 LTS'; archive='mysql.zip'; binary=(Join-Path $MysqlHomePath 'bin/mysqld.exe'); algorithm='SHA256';
       hash='a492371d687d2bab088b0062581144a0044b8964baefdf4faa579292b423d25c';
       url='https://cdn.mysql.com/Downloads/MySQL-8.4/mysql-8.4.11-winx64.zip' }
)
foreach ($package in $packages) {
    if (Test-Path -LiteralPath $package.binary) { Write-Host "$($package.name) already installed."; continue }
    $archivePath = Join-Path $ToolRoot $package.archive
    if (!(Test-Path -LiteralPath $archivePath)) {
        if ($SkipDownloads) { throw "Missing $($package.name). Run again without -SkipDownloads." }
        Write-Host "Downloading $($package.name)..."
        Invoke-WebRequest -Uri $package.url -OutFile $archivePath
    }
    if ((Get-FileHash -LiteralPath $archivePath -Algorithm $package.algorithm).Hash -ne $package.hash) {
        throw "Checksum mismatch: $($package.name). The archive was not extracted."
    }
    Expand-Archive -LiteralPath $archivePath -DestinationPath $ToolRoot -Force
    if (!(Test-Path -LiteralPath $package.binary)) { throw "Missing expected binary after extracting $($package.name)." }
}

# MySQL's Windows native path handling cannot reliably use a UTF-8 Chinese basedir.
# A junction points to .local; it does not copy or move the project or database.
if ($LocalRoot -match '^[\x00-\x7F]+$') { $mysqlAccessRoot = $LocalRoot }
else {
    if (!$MysqlAsciiAlias) {
        $ancestor = Split-Path -Parent $ProjectRoot
        while ($ancestor -and $ancestor -notmatch '^[\x00-\x7F]+$') { $ancestor = Split-Path -Parent $ancestor }
        if (!$ancestor) { throw 'Specify an ASCII -MysqlAsciiAlias path for the local runtime junction.' }
        $digest = [Convert]::ToHexString([Security.Cryptography.SHA256]::HashData([Text.Encoding]::UTF8.GetBytes($ProjectRoot))).Substring(0,10).ToLowerInvariant()
        $MysqlAsciiAlias = Join-Path $ancestor ".jianwei-runtime-$digest"
    }
    $mysqlAccessRoot = [IO.Path]::GetFullPath($MysqlAsciiAlias)
    if ($mysqlAccessRoot -notmatch '^[\x00-\x7F]+$') { throw 'MySQL alias must contain ASCII characters only.' }
    if (Test-Path -LiteralPath $mysqlAccessRoot) {
        $aliasItem = Get-Item -LiteralPath $mysqlAccessRoot
        if ($aliasItem.LinkType -ne 'Junction' -or [IO.Path]::GetFullPath($aliasItem.Target) -ne $LocalRoot) {
            throw 'The alias path already exists and does not point to this project .local. Nothing was overwritten.'
        }
    } else { New-Item -ItemType Junction -Path $mysqlAccessRoot -Target $LocalRoot | Out-Null }
}
$bootstrapPath = Join-Path $MysqlRoot 'bootstrap.sql'
if (Test-Path -LiteralPath $RuntimePath) {
    $runtime = Get-Content -LiteralPath $RuntimePath -Raw | ConvertFrom-Json -AsHashtable
    $runtime.mysqlAccessRoot = $mysqlAccessRoot
    $runtime | ConvertTo-Json | Set-Content -LiteralPath $RuntimePath -Encoding utf8
    if (Test-Path -LiteralPath (Join-Path $MysqlRoot 'data/mysql')) {
        Start-LocalMysql
        Write-Host 'Existing databases and credentials retained.'
        return
    }
    if ((Test-Path -LiteralPath (Join-Path $MysqlRoot 'data')) -or !(Test-Path -LiteralPath $bootstrapPath)) {
        throw 'Incomplete existing installation. Inspect .local/mysql before retrying; no data was overwritten.'
    }
} else {
    if ((Test-Path -LiteralPath (Join-Path $MysqlRoot 'data')) -or (Test-LocalPort 3307)) {
        throw 'MySQL data or port 3307 already exists. Setup stopped without overwriting or stopping anything.'
    }
    New-Item -ItemType Directory -Force -Path $MysqlRoot | Out-Null
    $rootSecret = [Convert]::ToHexString([Security.Cryptography.RandomNumberGenerator]::GetBytes(32)).ToLowerInvariant()
    $adminSecret = [Convert]::ToHexString([Security.Cryptography.RandomNumberGenerator]::GetBytes(32)).ToLowerInvariant()
    $appSecret = [Convert]::ToHexString([Security.Cryptography.RandomNumberGenerator]::GetBytes(32)).ToLowerInvariant()
    $runtime = @{ version=1; mysqlAccessRoot=$mysqlAccessRoot; mysqlPort=3307; database='jianwei'; testDatabase='jianwei_test'; username='jianwei_app'; password=$appSecret }
    $runtime | ConvertTo-Json | Set-Content -LiteralPath $RuntimePath -Encoding utf8
    @"
[client]
host=127.0.0.1
port=3307
protocol=tcp
user=jianwei_shutdown
password=$adminSecret
"@ | Set-Content -LiteralPath (Join-Path $MysqlRoot 'admin.cnf') -Encoding utf8
    # Retain the random local root credential separately; it is not used by the app or shutdown helper.
    [IO.File]::WriteAllText((Join-Path $MysqlRoot 'root-secret.txt'), $rootSecret, [Text.UTF8Encoding]::new($false))
    # Secrets contain only random hex digits. This ignored file is removed after startup.
    @"
ALTER USER 'root'@'localhost' IDENTIFIED BY '$rootSecret';
CREATE USER 'jianwei_shutdown'@'127.0.0.1' IDENTIFIED BY '$adminSecret';
GRANT SHUTDOWN ON *.* TO 'jianwei_shutdown'@'127.0.0.1';
CREATE DATABASE jianwei CHARACTER SET utf8mb4 COLLATE utf8mb4_0900_ai_ci;
CREATE DATABASE jianwei_test CHARACTER SET utf8mb4 COLLATE utf8mb4_0900_ai_ci;
CREATE USER 'jianwei_app'@'127.0.0.1' IDENTIFIED BY '$appSecret';
GRANT SELECT, INSERT, UPDATE, DELETE, CREATE, ALTER, INDEX, REFERENCES ON jianwei.* TO 'jianwei_app'@'127.0.0.1';
GRANT SELECT, INSERT, UPDATE, DELETE, CREATE, ALTER, INDEX, REFERENCES ON jianwei_test.* TO 'jianwei_app'@'127.0.0.1';
"@ | Set-Content -LiteralPath $bootstrapPath -Encoding utf8
}
$baseDir = (Join-Path $mysqlAccessRoot 'toolchains/mysql-8.4.11-winx64').Replace('\','/')
$dataDir = (Join-Path $mysqlAccessRoot 'mysql/data').Replace('\','/')
$errorLog = (Join-Path $mysqlAccessRoot 'mysql/error.log').Replace('\','/')
@"
[mysqld]
basedir="$baseDir"
datadir="$dataDir"
port=3307
bind-address=127.0.0.1
mysqlx=0
skip-name-resolve
character-set-server=utf8mb4
collation-server=utf8mb4_0900_ai_ci
innodb-buffer-pool-size=64M
max-connections=40
log-error="$errorLog"
pid-file="$($mysqlAccessRoot.Replace('\','/'))/mysql/server.pid"
"@ | Set-Content -LiteralPath (Join-Path $MysqlRoot 'my.ini') -Encoding utf8
Write-Host 'Initializing an isolated MySQL data directory...'
& (Join-Path $mysqlAccessRoot 'toolchains/mysql-8.4.11-winx64/bin/mysqld.exe') "--defaults-file=$(Join-Path $mysqlAccessRoot 'mysql/my.ini')" --initialize-insecure
if ($LASTEXITCODE -ne 0) { throw 'MySQL initialization failed. Inspect .local/mysql/error.log locally; no credentials are printed.' }
Start-LocalMysql -InitFile (Join-Path $mysqlAccessRoot 'mysql/bootstrap.sql')
Remove-Item -LiteralPath $bootstrapPath
Write-Host 'Setup complete. Credentials and database files are in ignored .local/. Run scripts/start-local.ps1 next.'
