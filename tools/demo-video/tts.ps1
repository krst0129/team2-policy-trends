param([string]$Dir, [int]$Rate = 1)
Add-Type -AssemblyName System.Speech
$scenes = Get-Content -Raw -Encoding UTF8 (Join-Path $Dir 'scenes.json') | ConvertFrom-Json
foreach ($s in $scenes) {
  $syn = New-Object System.Speech.Synthesis.SpeechSynthesizer
  $syn.SelectVoice('Microsoft Heami Desktop')
  $syn.Rate = $Rate
  $syn.SetOutputToWaveFile((Join-Path $Dir ($s.id + '.wav')))
  $syn.Speak($s.tts)
  $syn.Dispose()
}
