param(
  [int]$Samples = 3,
  [int]$IntervalSec = 10,
  [string]$Out = ''
)
$ErrorActionPreference = 'Stop'

function Get-Bucket($proc, [bool]$isRoot, [bool]$underServer) {
  $cmd = [string]$proc.CommandLine
  if ($proc.Name -notlike 'T3 Code*.exe') { return 'native-helpers' }
  if ($isRoot) { return 'electron-main' }
  if ($cmd -match '--type=') { return 'chromium' }
  if ($cmd -match 'server\.asar') { return 'node-server' }
  # Fresh match per process; the old sampler escaped the paren instead of the backslash and reused stale $Matches.
  if ([regex]::IsMatch($cmd, 'snapShot\\\w+\.cjs')) { return 'snapshot-workers' }
  if ($underServer) { return 'node-server' }
  return 'other-app'
}

function Get-Sample {
  $all = @(Get-CimInstance Win32_Process)
  $byParent = $all | Group-Object ParentProcessId -AsHashTable -AsString
  $exeName = { param($p) $p.Name -like 'T3 Code*.exe' }
  $roots = @($all | Where-Object {
    $p = $_
    (& $exeName $p) -and [string]$p.CommandLine -notmatch '--type=' -and
      -not ($all | Where-Object { $_.ProcessId -eq $p.ParentProcessId -and (& $exeName $_) })
  })
  if ($roots.Count -ne 1) { return @{ error = "expected 1 T3 Code main process, found $($roots.Count)" } }

  $perf = @{}
  foreach ($g in Get-Process) { $perf[[int]$g.Id] = $g }
  $rows = [System.Collections.Generic.List[object]]::new()
  $excluded = [System.Collections.Generic.List[object]]::new()
  $queue = [System.Collections.Queue]::new()
  $queue.Enqueue(@($roots[0], $true, $false))
  while ($queue.Count) {
    $proc, $isRoot, $underServer = $queue.Dequeue()
    $bucket = Get-Bucket $proc $isRoot $underServer
    $gp = $perf[[int]$proc.ProcessId]
    if ($gp) {
      $rows.Add([pscustomobject]@{
        pid = [int]$proc.ProcessId; bucket = $bucket
        privMB = [math]::Round($gp.PrivateMemorySize64 / 1MB, 1)
        wsMB = [math]::Round($gp.WorkingSet64 / 1MB, 1)
        cpuS = [math]::Round($gp.TotalProcessorTime.TotalSeconds, 2)
      })
    }
    foreach ($child in @($byParent[[string]$proc.ProcessId])) {
      if (-not $child) { continue }
      # Only walk through app processes; any other child of the server roots the agent subtree.
      $serverSide = $underServer -or $bucket -eq 'node-server'
      if ((& $exeName $child) -or $child.Name -like 't3-resource-monitor*' -or -not $serverSide) {
        $queue.Enqueue(@($child, $false, $serverSide))
      } else {
        $excluded.Add($child)
      }
    }
  }

  $agentPids = @{}
  $stack = [System.Collections.Stack]::new()
  foreach ($e in $excluded) { $stack.Push($e) }
  while ($stack.Count) {
    $p = $stack.Pop()
    if ($agentPids.ContainsKey([int]$p.ProcessId)) { continue }
    $agentPids[[int]$p.ProcessId] = 1
    foreach ($c in @($byParent[[string]$p.ProcessId])) { if ($c) { $stack.Push($c) } }
  }
  $agentPriv = 0; $agentWs = 0
  foreach ($id in $agentPids.Keys) { if ($perf[$id]) { $agentPriv += $perf[$id].PrivateMemorySize64; $agentWs += $perf[$id].WorkingSet64 } }

  @{
    time = (Get-Date).ToString('o')
    appUptimeSec = [math]::Round(((Get-Date) - $roots[0].CreationDate).TotalSeconds)
    processes = $rows
    agentSubtree = @{ n = $agentPids.Count; privMB = [math]::Round($agentPriv / 1MB, 1); wsMB = [math]::Round($agentWs / 1MB, 1) }
  }
}

function Get-Buckets($rows) {
  $names = @('chromium', 'electron-main', 'node-server', 'snapshot-workers', 'native-helpers', 'other-app')
  $out = [ordered]@{}
  foreach ($n in $names + 'total-app') {
    $sel = if ($n -eq 'total-app') { $rows } else { @($rows | Where-Object bucket -eq $n) }
    $out[$n] = [ordered]@{
      n = @($sel).Count
      privMB = [math]::Round((($sel | Measure-Object privMB -Sum).Sum + 0), 1)
      wsMB = [math]::Round((($sel | Measure-Object wsMB -Sum).Sum + 0), 1)
      cpuS = [math]::Round((($sel | Measure-Object cpuS -Sum).Sum + 0), 2)
    }
  }
  $out
}

$taken = @()
for ($i = 1; $i -le $Samples; $i++) {
  $s = Get-Sample
  if ($s.error) { $taken = @(); $failure = $s.error; break }
  $taken += $s
  if ($i -lt $Samples) { Start-Sleep -Seconds $IntervalSec }
}

$result = [ordered]@{ samples = @(); cpuDeltaS = $null; intervalSec = $IntervalSec }
if ($failure) {
  $result.failed = $failure
} else {
  foreach ($s in $taken) {
    $result.samples += [ordered]@{ time = $s.time; buckets = Get-Buckets $s.processes; agentSubtree = $s.agentSubtree; processes = $s.processes }
  }
  # CPU delta counts only PIDs alive in both the first and last sample.
  $first = @{}; foreach ($p in $taken[0].processes) { $first[$p.pid] = $p }
  $delta = [ordered]@{}
  foreach ($p in $taken[-1].processes) {
    if (-not $first.ContainsKey($p.pid)) { continue }
    $d = $p.cpuS - $first[$p.pid].cpuS
    foreach ($b in @($p.bucket, 'total-app')) { $delta[$b] = [math]::Round(($delta[$b] + $d), 2) }
  }
  $result.cpuDeltaS = $delta
  $result.appUptimeSec = $taken[0].appUptimeSec
  $result.windowSec = [math]::Round(([datetime]$taken[-1].time - [datetime]$taken[0].time).TotalSeconds, 1)
}

$json = $result | ConvertTo-Json -Depth 8
if ($Out) { $json | Set-Content -Path $Out -Encoding utf8 } else { $json }
