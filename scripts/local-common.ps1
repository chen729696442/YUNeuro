# Windows 本地 Java / MySQL 工具共用函数，所有机器配置保存在被忽略的 .local 中。
Set-StrictMode -Version Latest
$ErrorActionPreference = 'Stop'
$ProjectRoot = Split-Path -Parent $PSScriptRoot
$LocalRoot = Join-Path $ProjectRoot '.local'
$ToolRoot = Join-Path $LocalRoot 'toolchains'
$JavaHomePath = Join-Path $ToolRoot 'jdk-21.0.12.1+1'
$MavenPath = Join-Path $ToolRoot 'apache-maven-3.9.16/bin/mvn.cmd'
$MysqlHomePath = Join-Path $ToolRoot 'mysql-8.4.11-winx64'
$MysqlRoot = Join-Path $LocalRoot 'mysql'
$RuntimePath = Join-Path $LocalRoot 'runtime.json'

function Read-LocalRuntime {
    if (!(Test-Path -LiteralPath $RuntimePath)) { throw 'Run scripts/setup-local.ps1 first.' }
    return Get-Content -LiteralPath $RuntimePath -Raw | ConvertFrom-Json
}

function Test-LocalPort([int]$Port) {
    $client = [Net.Sockets.TcpClient]::new()
    try { $client.Connect('127.0.0.1', $Port); return $true }
    catch { return $false }
    finally { $client.Dispose() }
}

function Save-ProcessState($Process, [string]$StatePath) {
    @{ pid = $Process.Id; executable = $Process.Path; startedUtc = $Process.StartTime.ToUniversalTime().ToString('O') } |
        ConvertTo-Json | Set-Content -LiteralPath $StatePath -Encoding utf8
}

function Get-OwnedProcess([string]$StatePath) {
    # 同时核对路径与启动时间，避免系统复用 PID 后误认并停止其他程序。
    if (!(Test-Path -LiteralPath $StatePath)) { return $null }
    $state = Get-Content -LiteralPath $StatePath -Raw | ConvertFrom-Json
    $found = Get-Process -Id $state.pid -ErrorAction SilentlyContinue
    # PowerShell 7.5 起会把 JSON 的 ISO 日期自动转为 DateTime，需统一比较 UTC 时钟刻度。
    $recordedStart = if ($state.startedUtc -is [datetime]) { $state.startedUtc.ToUniversalTime().Ticks }
        else { [datetimeoffset]::Parse($state.startedUtc).UtcTicks }
    if ($found -and $found.Path -eq $state.executable -and
        $found.StartTime.ToUniversalTime().Ticks -eq $recordedStart) { return $found }
    return $null
}

function Start-LocalMysql([string]$InitFile = '') {
    $runtime = Read-LocalRuntime
    $mysqlAccess = Join-Path $runtime.mysqlAccessRoot 'mysql'
    $mysqlBinary = Join-Path $runtime.mysqlAccessRoot 'toolchains/mysql-8.4.11-winx64/bin'
    $statePath = Join-Path $MysqlRoot 'process.json'
    $existing = Get-OwnedProcess $statePath
    if (Test-LocalPort $runtime.mysqlPort) {
        if (!$existing) { throw "Port $($runtime.mysqlPort) is occupied by another process. Nothing was stopped." }
    } else {
        $mysqlArguments = @('"--defaults-file=' + (Join-Path $mysqlAccess 'my.ini') + '"')
        if ($InitFile) { $mysqlArguments += '"--init-file=' + $InitFile + '"' }
        $running = Start-Process -FilePath (Join-Path $mysqlBinary 'mysqld.exe') -ArgumentList $mysqlArguments `
            -WindowStyle Hidden -PassThru -RedirectStandardOutput (Join-Path $MysqlRoot 'stdout.log') `
            -RedirectStandardError (Join-Path $MysqlRoot 'stderr.log')
        Start-Sleep -Milliseconds 300
        if ($running.HasExited) { throw 'MySQL exited. Inspect .local/mysql/error.log and stderr.log locally.' }
        Save-ProcessState $running $statePath
    }
    $admin = Join-Path $mysqlBinary 'mysql.exe'
    $adminConfig = Join-Path $mysqlAccess 'admin.cnf'
    for ($attempt = 0; $attempt -lt 120; $attempt++) {
        # mysqladmin ping 在认证失败时也可能返回成功，必须用实际通过认证的查询判断就绪。
        & $admin "--defaults-extra-file=$adminConfig" --batch --skip-column-names --execute='SELECT 1' 2>$null | Out-Null
        if ($LASTEXITCODE -eq 0) {
            # Windows mysqld 包含监护父进程与服务子进程，应记录真正监听端口的服务进程。
            $pidFile = Join-Path $MysqlRoot 'server.pid'
            if (Test-Path -LiteralPath $pidFile) {
                $serverPid = (Get-Content -LiteralPath $pidFile -Raw).Trim()
                if ($serverPid -notmatch '^\d+$') { throw 'Unexpected MySQL PID file.' }
                $mysqlServer = Get-Process -Id ([int]$serverPid) -ErrorAction Stop
                if ($mysqlServer.Path -ne (Join-Path $mysqlBinary 'mysqld.exe')) { throw 'MySQL PID does not match the installed executable.' }
                Save-ProcessState $mysqlServer $statePath
            }
            Write-Host "MySQL ready on 127.0.0.1:$($runtime.mysqlPort)."; return
        }
        Start-Sleep -Milliseconds 500
    }
    throw 'MySQL startup timed out. Inspect .local/mysql/error.log locally.'
}

function Invoke-LocalMaven([string[]]$Goals) {
    # 只临时设置当前进程的 JAVA_HOME，构建结束后恢复原值，不修改系统环境。
    $previousJava = $env:JAVA_HOME
    try {
        $env:JAVA_HOME = $JavaHomePath
        & $MavenPath -f (Join-Path $ProjectRoot 'backend/pom.xml') "-Dmaven.repo.local=$LocalRoot/m2" -B -ntp @Goals
        if ($LASTEXITCODE -ne 0) { throw 'Maven failed; see the build output above.' }
    } finally { $env:JAVA_HOME = $previousJava }
}
