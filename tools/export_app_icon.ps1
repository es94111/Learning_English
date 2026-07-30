param(
    [string]$SourcePath = (
        Join-Path $PSScriptRoot '..\assets\branding\app_icon_source.png'
    )
)

$ErrorActionPreference = 'Stop'
$workspacePath = (Resolve-Path (Join-Path $PSScriptRoot '..')).Path
$resolvedSourcePath = (Resolve-Path $SourcePath).Path

Add-Type -AssemblyName System.Drawing
Add-Type -ReferencedAssemblies System.Drawing -TypeDefinition @'
using System;
using System.Drawing;
using System.Drawing.Drawing2D;
using System.Drawing.Imaging;
using System.IO;
using System.Runtime.InteropServices;

public static class RecallLoopIconExporter
{
    private static readonly Color Forest = Color.FromArgb(255, 20, 107, 85);
    private static readonly Color Cream = Color.FromArgb(255, 247, 246, 240);
    private static readonly Color Coral = Color.FromArgb(255, 233, 107, 82);

    public static void Export(string sourcePath, string workspacePath)
    {
        using (var source = new Bitmap(sourcePath))
        using (var foreground = ExtractForeground(source))
        {
            var assetDir = Path.Combine(workspacePath, "assets", "branding");
            Directory.CreateDirectory(assetDir);

            using (var foreground1024 = Resize(foreground, 1024))
            {
                foreground1024.Save(
                    Path.Combine(assetDir, "app_icon_foreground.png"),
                    ImageFormat.Png
                );
            }
            using (var icon1024 = Composite(foreground, 1024))
            {
                icon1024.Save(
                    Path.Combine(assetDir, "app_icon.png"),
                    ImageFormat.Png
                );
            }

            var resPath = Path.Combine(
                workspacePath,
                "android",
                "app",
                "src",
                "main",
                "res"
            );
            ExportLegacy(foreground, resPath, "mdpi", 48);
            ExportLegacy(foreground, resPath, "hdpi", 72);
            ExportLegacy(foreground, resPath, "xhdpi", 96);
            ExportLegacy(foreground, resPath, "xxhdpi", 144);
            ExportLegacy(foreground, resPath, "xxxhdpi", 192);

            ExportForeground(foreground, resPath, "mdpi", 108);
            ExportForeground(foreground, resPath, "hdpi", 162);
            ExportForeground(foreground, resPath, "xhdpi", 216);
            ExportForeground(foreground, resPath, "xxhdpi", 324);
            ExportForeground(foreground, resPath, "xxxhdpi", 432);
        }
    }

    private static void ExportLegacy(
        Bitmap foreground,
        string resPath,
        string density,
        int size
    )
    {
        var directory = Path.Combine(resPath, "mipmap-" + density);
        Directory.CreateDirectory(directory);
        using (var bitmap = Composite(foreground, size))
        {
            bitmap.Save(
                Path.Combine(directory, "ic_launcher.png"),
                ImageFormat.Png
            );
        }
    }

    private static void ExportForeground(
        Bitmap foreground,
        string resPath,
        string density,
        int size
    )
    {
        var directory = Path.Combine(resPath, "mipmap-" + density);
        Directory.CreateDirectory(directory);
        using (var bitmap = Resize(foreground, size))
        {
            bitmap.Save(
                Path.Combine(directory, "ic_launcher_foreground.png"),
                ImageFormat.Png
            );
        }
    }

    private static Bitmap ExtractForeground(Bitmap input)
    {
        var bitmap = new Bitmap(
            input.Width,
            input.Height,
            PixelFormat.Format32bppArgb
        );
        using (var graphics = Graphics.FromImage(bitmap))
        {
            graphics.CompositingMode = CompositingMode.SourceCopy;
            graphics.DrawImageUnscaled(input, 0, 0);
        }

        var rect = new Rectangle(0, 0, bitmap.Width, bitmap.Height);
        var bits = bitmap.LockBits(
            rect,
            ImageLockMode.ReadWrite,
            PixelFormat.Format32bppArgb
        );
        var byteCount = Math.Abs(bits.Stride) * bitmap.Height;
        var pixels = new byte[byteCount];
        Marshal.Copy(bits.Scan0, pixels, 0, byteCount);

        for (var y = 0; y < bitmap.Height; y++)
        {
            for (var x = 0; x < bitmap.Width; x++)
            {
                var index = y * bits.Stride + x * 4;
                var blue = pixels[index];
                var green = pixels[index + 1];
                var red = pixels[index + 2];
                var alpha = Clamp((red - 35) * 255 / 175);
                if (alpha < 5)
                {
                    alpha = 0;
                }

                var isCoral = red > green + 30 && red > blue + 30;
                var color = isCoral ? Coral : Cream;
                pixels[index] = color.B;
                pixels[index + 1] = color.G;
                pixels[index + 2] = color.R;
                pixels[index + 3] = (byte)alpha;
            }
        }

        Marshal.Copy(pixels, 0, bits.Scan0, byteCount);
        bitmap.UnlockBits(bits);
        return bitmap;
    }

    private static int Clamp(int value)
    {
        return Math.Max(0, Math.Min(255, value));
    }

    private static Bitmap Resize(Bitmap input, int size)
    {
        var output = new Bitmap(size, size, PixelFormat.Format32bppArgb);
        output.SetResolution(96, 96);
        using (var graphics = Graphics.FromImage(output))
        using (var attributes = new ImageAttributes())
        {
            graphics.CompositingMode = CompositingMode.SourceCopy;
            SetHighQuality(graphics);
            attributes.SetWrapMode(WrapMode.TileFlipXY);
            graphics.DrawImage(
                input,
                new Rectangle(0, 0, size, size),
                0,
                0,
                input.Width,
                input.Height,
                GraphicsUnit.Pixel,
                attributes
            );
        }
        return output;
    }

    private static Bitmap Composite(Bitmap foreground, int size)
    {
        var output = new Bitmap(size, size, PixelFormat.Format32bppArgb);
        output.SetResolution(96, 96);
        using (var graphics = Graphics.FromImage(output))
        using (var attributes = new ImageAttributes())
        {
            graphics.Clear(Forest);
            graphics.CompositingMode = CompositingMode.SourceOver;
            SetHighQuality(graphics);
            attributes.SetWrapMode(WrapMode.TileFlipXY);
            graphics.DrawImage(
                foreground,
                new Rectangle(0, 0, size, size),
                0,
                0,
                foreground.Width,
                foreground.Height,
                GraphicsUnit.Pixel,
                attributes
            );
        }
        return output;
    }

    private static void SetHighQuality(Graphics graphics)
    {
        graphics.CompositingQuality = CompositingQuality.HighQuality;
        graphics.InterpolationMode = InterpolationMode.HighQualityBicubic;
        graphics.PixelOffsetMode = PixelOffsetMode.HighQuality;
        graphics.SmoothingMode = SmoothingMode.HighQuality;
    }
}
'@

[RecallLoopIconExporter]::Export($resolvedSourcePath, $workspacePath)
Write-Output 'RecallLoop app icon assets exported.'
