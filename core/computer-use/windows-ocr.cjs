'use strict';

const path = require('node:path');
const { execFile } = require('node:child_process');

// Windows PowerShell hosts the system WinRT OCR APIs. Image bytes stay on the
// child stdin. No temp file, shell command interpolation, or network is used.
const script = String.raw`
$ErrorActionPreference = 'Stop'
[Console]::OutputEncoding = [Text.UTF8Encoding]::new()
Add-Type -AssemblyName System.Runtime.WindowsRuntime
$null = [Windows.Media.Ocr.OcrEngine, Windows.Foundation, ContentType=WindowsRuntime]
$null = [Windows.Globalization.Language, Windows.Foundation, ContentType=WindowsRuntime]
$null = [Windows.Graphics.Imaging.BitmapDecoder, Windows.Foundation, ContentType=WindowsRuntime]
$null = [Windows.Graphics.Imaging.SoftwareBitmap, Windows.Foundation, ContentType=WindowsRuntime]
$null = [Windows.Graphics.Imaging.BitmapTransform, Windows.Foundation, ContentType=WindowsRuntime]
$null = [Windows.Graphics.Imaging.BitmapPixelFormat, Windows.Foundation, ContentType=WindowsRuntime]
$null = [Windows.Graphics.Imaging.BitmapAlphaMode, Windows.Foundation, ContentType=WindowsRuntime]
$null = [Windows.Graphics.Imaging.ExifOrientationMode, Windows.Foundation, ContentType=WindowsRuntime]
$null = [Windows.Graphics.Imaging.ColorManagementMode, Windows.Foundation, ContentType=WindowsRuntime]
$null = [Windows.Media.Ocr.OcrResult, Windows.Foundation, ContentType=WindowsRuntime]
$null = [Windows.Storage.Streams.InMemoryRandomAccessStream, Windows.Foundation, ContentType=WindowsRuntime]
$null = [Windows.Storage.Streams.DataWriter, Windows.Foundation, ContentType=WindowsRuntime]
$asTask = [System.WindowsRuntimeSystemExtensions].GetMethods() | Where-Object {
  $_.Name -eq 'AsTask' -and $_.IsGenericMethod -and $_.GetParameters().Count -eq 1 -and
  $_.GetParameters()[0].ParameterType.Name.StartsWith('IAsyncOperation')
} | Select-Object -First 1
function Wait-WinRT($operation, [type] $resultType) {
  $task = $asTask.MakeGenericMethod($resultType).Invoke($null, @($operation))
  $task.GetAwaiter().GetResult()
}
function Convert-OcrGroup($group, [double] $scaleX, [double] $scaleY) {
  $boxes = @($group | ForEach-Object BoundingRect)
  $left = ($boxes.X | Measure-Object -Minimum).Minimum
  $top = ($boxes.Y | Measure-Object -Minimum).Minimum
  $right = ($boxes | ForEach-Object { $_.X + $_.Width } | Measure-Object -Maximum).Maximum
  $bottom = ($boxes | ForEach-Object { $_.Y + $_.Height } | Measure-Object -Maximum).Maximum
  @{ label=($group.Text -join ' '); x=$left/$scaleX; y=$top/$scaleY;
     width=($right-$left)/$scaleX; height=($bottom-$top)/$scaleY }
}
$inputData = [Console]::In.ReadToEnd() | ConvertFrom-Json
$stream = [Windows.Storage.Streams.InMemoryRandomAccessStream]::new()
$writer = [Windows.Storage.Streams.DataWriter]::new($stream)
try {
  $bytes = [Convert]::FromBase64String($inputData.png)
  if ($inputData.region) {
    Add-Type -AssemblyName System.Drawing
    $source = [IO.MemoryStream]::new($bytes)
    $output = [IO.MemoryStream]::new()
    try {
      $image = [Drawing.Bitmap]::new($source)
      $r = $inputData.region
      $rect = [Drawing.Rectangle]::new($r.x,$r.y,$r.width,$r.height)
      if ($rect.Right -gt $image.Width -or $rect.Bottom -gt $image.Height) { throw 'Outside frame' }
      $crop = $image.Clone($rect,[Drawing.Imaging.PixelFormat]::Format24bppRgb)
      $scaled = [Drawing.Bitmap]::new(($rect.Width*3),($rect.Height*3),[Drawing.Imaging.PixelFormat]::Format24bppRgb)
      try {
        $g = [Drawing.Graphics]::FromImage($scaled)
        try {
          $g.InterpolationMode = [Drawing.Drawing2D.InterpolationMode]::HighQualityBicubic
          $g.DrawImage($crop,0,0,$scaled.Width,$scaled.Height)
        } finally { $g.Dispose() }
        $scaled.Save($output,[Drawing.Imaging.ImageFormat]::Png)
      } finally { $scaled.Dispose() }
      $bytes = $output.ToArray()
    } finally {
      if ($crop) { $crop.Dispose() }
      if ($image) { $image.Dispose() }
      $output.Dispose()
      $source.Dispose()
    }
  }
  $writer.WriteBytes($bytes)
  $null = Wait-WinRT ($writer.StoreAsync()) ([uint32])
  $null = $writer.DetachStream()
  $stream.Seek(0)
  $decoder = Wait-WinRT ([Windows.Graphics.Imaging.BitmapDecoder]::CreateAsync($stream)) ([Windows.Graphics.Imaging.BitmapDecoder])
  $max = [Windows.Media.Ocr.OcrEngine]::MaxImageDimension
  $scale = [Math]::Min(2.0,$max/[double][Math]::Max($decoder.PixelWidth,$decoder.PixelHeight))
  if ($scale -lt 0.75) { throw 'Window image exceeds OCR dimensions' }
  $transform = [Windows.Graphics.Imaging.BitmapTransform]::new()
  $transform.ScaledWidth = [uint32][Math]::Floor($decoder.PixelWidth*$scale)
  $transform.ScaledHeight = [uint32][Math]::Floor($decoder.PixelHeight*$scale)
  $xScale = $transform.ScaledWidth/[double]$decoder.PixelWidth
  $yScale = $transform.ScaledHeight/[double]$decoder.PixelHeight
  if ($inputData.region) { $xScale *= 3; $yScale *= 3 }
  $bitmap = Wait-WinRT ($decoder.GetSoftwareBitmapAsync(
    [Windows.Graphics.Imaging.BitmapPixelFormat]::Bgra8,
    [Windows.Graphics.Imaging.BitmapAlphaMode]::Ignore,$transform,
    [Windows.Graphics.Imaging.ExifOrientationMode]::IgnoreExifOrientation,
    [Windows.Graphics.Imaging.ColorManagementMode]::DoNotColorManage)) ([Windows.Graphics.Imaging.SoftwareBitmap])
  try {
    $languages = @([Windows.Media.Ocr.OcrEngine]::AvailableRecognizerLanguages | ForEach-Object LanguageTag)
    $wanted = if ($inputData.han) { $languages | Where-Object { $_ -match '^zh-(?:Hans|CN)' } | Select-Object -First 1 } else { $languages | Where-Object { $_ -match '^en-' } | Select-Object -First 1 }
    if (!$wanted) { throw 'Requested local OCR language unavailable' }
    $engine = [Windows.Media.Ocr.OcrEngine]::TryCreateFromLanguage([Windows.Globalization.Language]::new($wanted))
    if (!$engine) { throw 'Requested local OCR engine unavailable' }
    $ocr = Wait-WinRT ($engine.RecognizeAsync($bitmap)) ([Windows.Media.Ocr.OcrResult])
    $lines = @(foreach ($line in $ocr.Lines) {
      $group = @()
      $previous = $null
      foreach ($word in $line.Words) {
        $box = $word.BoundingRect
        if ($previous -and ($box.X - ($previous.X + $previous.Width)) -gt [Math]::Max(9.0,$box.Height*0.8)) {
          Convert-OcrGroup $group $xScale $yScale
          $group = @()
        }
        $group += $word
        $previous = $box
      }
      if ($group.Count) { Convert-OcrGroup $group $xScale $yScale }
    })
    @{ language=$wanted; lines=$lines } | ConvertTo-Json -Compress -Depth 4
  } finally { $bitmap.Dispose() }
} finally { $writer.Dispose(); $stream.Dispose() }
`;

function recognize(png, han, signal, region) {
  if (region && (![region.x,region.y,region.width,region.height].every(Number.isSafeInteger) ||
      region.x<0 || region.y<0 || region.width<3 || region.height<3 ||
      region.width>720 || region.height>180)) throw Error('Invalid local OCR region');
  if (!Buffer.isBuffer(png) || png.length < 8 || png.length > 8 * 1024 * 1024) {
    throw Error('Invalid window image for local OCR');
  }
  const shell = path.join(process.env.SystemRoot, 'System32', 'WindowsPowerShell', 'v1.0', 'powershell.exe');
  const command = Buffer.from(script, 'utf16le').toString('base64');
  return new Promise((resolve, reject) => {
    const child = execFile(shell, ['-NoProfile', '-NonInteractive', '-EncodedCommand', command],
      { signal, windowsHide: true, timeout: 10000, maxBuffer: 256 * 1024 }, (error, stdout) => {
        if (error) return reject(Error('本机窗口文字识别不可用'));
        try {
          const { lines } = JSON.parse(stdout);
          if (!Array.isArray(lines)) throw Error('Invalid OCR result');
          resolve(lines.filter(line => typeof line.label === 'string' && line.label.length <= 160 &&
            ['x','y','width','height'].every(key => Number.isFinite(line[key]) && line[key] >= 0)));
        } catch {
          reject(Error('本机窗口文字识别回执无效'));
        }
      });
    child.stdin.on('error', () => {});
    child.stdin.end(JSON.stringify({ png: png.toString('base64'), han, region }));
  });
}

module.exports = { recognize };
