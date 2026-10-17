[CmdletBinding()]
param([ValidateRange(1024,65535)][int]$Port=8080, [switch]$StopMysql)
. (Join-Path $PSScriptRoot 'local-common.ps1')
$serverState = Join-Path $LocalRoot "server-$Port.json"
$server = Get-OwnedProcess $serverState
# 仅停止路径与启动时间都匹配的 Java；MySQL 使用专用账号执行正常关闭。
if ($server) { Stop-Process -Id $server.Id; $server.WaitForExit(10000) | Out-Null; Write-Host "Stopped application on port $Port." }
elseif (Test-LocalPort $Port) { throw "Port $Port belongs to an unrecognized process; it was not stopped." }
if ($StopMysql) {
    $mysql = Get-OwnedProcess (Join-Path $MysqlRoot 'process.json')
    if (!$mysql) { throw 'No owned MySQL process found; nothing was stopped.' }
    $runtime = Read-LocalRuntime
    & (Join-Path $runtime.mysqlAccessRoot 'toolchains/mysql-8.4.11-winx64/bin/mysqladmin.exe') "--defaults-extra-file=$(Join-Path $runtime.mysqlAccessRoot 'mysql/admin.cnf')" shutdown
    if ($LASTEXITCODE -ne 0) { throw 'MySQL shutdown failed. Inspect local logs.' }
    $mysql.WaitForExit(15000) | Out-Null
    Write-Host 'MySQL shut down cleanly.'
}
