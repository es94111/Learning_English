param(
    [string]$IconPath = (
        Join-Path $PSScriptRoot '..\assets\branding\app_icon.png'
    ),
    [string]$ForegroundPath = (
        Join-Path $PSScriptRoot '..\assets\branding\app_icon_foreground.png'
    ),
    [string]$OutputDirectory = (
        Join-Path $PSScriptRoot '..\artifacts\play-store'
    )
)

$ErrorActionPreference = 'Stop'
$resolvedIconPath = (Resolve-Path $IconPath).Path
$resolvedForegroundPath = (Resolve-Path $ForegroundPath).Path
$resolvedOutputDirectory = [System.IO.Path]::GetFullPath($OutputDirectory)
New-Item -ItemType Directory -Force -Path $resolvedOutputDirectory | Out-Null

Add-Type -AssemblyName System.Drawing
Add-Type -ReferencedAssemblies System.Drawing -TypeDefinition @'
using System;
using System.Drawing;
using System.Drawing.Drawing2D;
using System.Drawing.Imaging;
using System.IO;

public static class PlayStoreGraphicsExporter
{
    private static readonly Color Forest = Color.FromArgb(255, 20, 107, 85);
    private static readonly Color DarkForest = Color.FromArgb(255, 11, 76, 61);
    private static readonly Color Cream = Color.FromArgb(255, 247, 246, 240);
    private static readonly Color Mint = Color.FromArgb(255, 221, 244, 234);
    private static readonly Color Coral = Color.FromArgb(255, 233, 107, 82);
    private static readonly Color Gold = Color.FromArgb(255, 231, 172, 57);

    public static void Export(
        string iconPath,
        string foregroundPath,
        string outputDirectory
    )
    {
        Directory.CreateDirectory(outputDirectory);
        using (var icon = new Bitmap(iconPath))
        using (var foreground = new Bitmap(foregroundPath))
        {
            ExportIcon(icon, Path.Combine(outputDirectory, "app-icon-512.png"));
            ExportFeatureGraphic(
                foreground,
                Path.Combine(
                    outputDirectory,
                    "feature-graphic-1024x500.png"
                )
            );
            ExportPhoneScreenshots(icon, outputDirectory);
        }
    }

    private static void ExportIcon(Bitmap icon, string outputPath)
    {
        using (var output = new Bitmap(512, 512, PixelFormat.Format32bppArgb))
        using (var graphics = Graphics.FromImage(output))
        {
            SetHighQuality(graphics);
            graphics.DrawImage(icon, new Rectangle(0, 0, 512, 512));
            output.Save(outputPath, ImageFormat.Png);
        }
    }

    private static void ExportFeatureGraphic(Bitmap icon, string outputPath)
    {
        using (var output = new Bitmap(1024, 500, PixelFormat.Format32bppArgb))
        using (var graphics = Graphics.FromImage(output))
        using (var backgroundBrush = new SolidBrush(Forest))
        using (var loopBrush = new SolidBrush(Color.FromArgb(22, Cream)))
        using (var creamBrush = new SolidBrush(Cream))
        using (var mintBrush = new SolidBrush(Mint))
        using (var coralBrush = new SolidBrush(Coral))
        using (var goldBrush = new SolidBrush(Gold))
        using (var nameFont = new Font("Microsoft JhengHei UI", 54, FontStyle.Bold))
        using (var taglineFont = new Font("Microsoft JhengHei UI", 26, FontStyle.Bold))
        using (var chipFont = new Font("Microsoft JhengHei UI", 15, FontStyle.Bold))
        {
            SetHighQuality(graphics);
            graphics.FillRectangle(backgroundBrush, 0, 0, 1024, 500);

            graphics.FillEllipse(loopBrush, -135, -205, 540, 540);
            graphics.FillEllipse(loopBrush, 785, 250, 330, 330);
            using (var darkBrush = new SolidBrush(DarkForest))
            {
                graphics.FillEllipse(darkBrush, -52, -122, 370, 370);
            }

            graphics.DrawImage(icon, new Rectangle(72, 105, 290, 290));

            graphics.DrawString("RecallLoop", nameFont, creamBrush, 410, 92);
            graphics.DrawString(
                "\u6bcf\u5929\u4e00\u5c0f\u6b65\uff0c\u628a\u82f1\u6587\u7559\u5728\u8166\u4e2d",
                taglineFont,
                creamBrush,
                414,
                180
            );

            DrawChip(
                graphics,
                "\u771f\u5be6\u4f8b\u53e5",
                chipFont,
                mintBrush,
                Forest,
                414,
                260,
                128
            );
            DrawChip(
                graphics,
                "\u4e3b\u52d5\u56de\u61b6",
                chipFont,
                coralBrush,
                Cream,
                554,
                260,
                128
            );
            DrawChip(
                graphics,
                "\u81ea\u9069\u61c9\u8907\u7fd2",
                chipFont,
                goldBrush,
                DarkForest,
                694,
                260,
                148
            );

            using (var supportingFont = new Font(
                "Microsoft JhengHei UI",
                18,
                FontStyle.Regular
            ))
            {
                graphics.DrawString(
                    "\u586b\u7a7a\u30fb\u62fc\u5b57\u30fb\u53e5\u5b50\u6392\u5e8f\u30fb\u4f8b\u53e5\u97f3\u8a0a",
                    supportingFont,
                    mintBrush,
                    416,
                    335
                );
            }

            output.Save(outputPath, ImageFormat.Png);
        }
    }

    private static void ExportPhoneScreenshots(
        Bitmap icon,
        string outputDirectory
    )
    {
        var phoneDirectory = Path.Combine(outputDirectory, "phone");
        Directory.CreateDirectory(phoneDirectory);
        ExportPhoneScreen(
            icon,
            0,
            Path.Combine(phoneDirectory, "01-learn-with-examples.png")
        );
        ExportPhoneScreen(
            icon,
            1,
            Path.Combine(phoneDirectory, "02-choose-your-level.png")
        );
        ExportPhoneScreen(
            icon,
            2,
            Path.Combine(phoneDirectory, "03-set-daily-goal.png")
        );
    }

    private static void ExportPhoneScreen(
        Bitmap icon,
        int page,
        string outputPath
    )
    {
        using (var output = new Bitmap(
            1080,
            1920,
            PixelFormat.Format32bppArgb
        ))
        using (var graphics = Graphics.FromImage(output))
        using (var creamBrush = new SolidBrush(Cream))
        using (var forestBrush = new SolidBrush(Forest))
        using (var darkBrush = new SolidBrush(DarkForest))
        using (var mintBrush = new SolidBrush(Mint))
        using (var coralBrush = new SolidBrush(Coral))
        using (var goldBrush = new SolidBrush(Gold))
        using (var whiteBrush = new SolidBrush(Color.White))
        using (var mutedBrush = new SolidBrush(Color.FromArgb(255, 74, 93, 87)))
        using (var titleFont = new Font(
            "Microsoft JhengHei UI",
            46,
            FontStyle.Bold
        ))
        using (var subtitleFont = new Font(
            "Microsoft JhengHei UI",
            25,
            FontStyle.Regular
        ))
        using (var brandFont = new Font(
            "Microsoft JhengHei UI",
            31,
            FontStyle.Bold
        ))
        using (var buttonFont = new Font(
            "Microsoft JhengHei UI",
            31,
            FontStyle.Bold
        ))
        {
            SetHighQuality(graphics);
            graphics.FillRectangle(creamBrush, 0, 0, 1080, 1920);
            graphics.DrawImage(icon, new Rectangle(54, 46, 78, 78));
            graphics.DrawString("RecallLoop", brandFont, darkBrush, 153, 60);

            if (page == 0)
            {
                DrawCenteredText(
                    graphics,
                    "\u7528\u771f\u5be6\u4f8b\u53e5\uff0c\u628a\u82f1\u6587\u7559\u5728\u8166\u4e2d",
                    titleFont,
                    darkBrush,
                    new RectangleF(70, 175, 940, 150)
                );
                DrawCenteredText(
                    graphics,
                    "\u586b\u7a7a\u3001\u62fc\u5b57\u8207\u6392\u5e8f\u4ea4\u66ff\u7df4\u7fd2\uff0c\u6bcf\u984c\u7acb\u5373\u56de\u994b",
                    subtitleFont,
                    mutedBrush,
                    new RectangleF(90, 345, 900, 80)
                );
                DrawExamplesPanel(
                    graphics,
                    forestBrush,
                    darkBrush,
                    mintBrush,
                    coralBrush,
                    goldBrush,
                    whiteBrush,
                    mutedBrush
                );
                DrawPrimaryButton(
                    graphics,
                    forestBrush,
                    whiteBrush,
                    buttonFont,
                    "\u958b\u59cb\u4eca\u65e5\u7df4\u7fd2"
                );
            }
            else if (page == 1)
            {
                DrawCenteredText(
                    graphics,
                    "\u9078\u64c7\u76ee\u524d\u7a0b\u5ea6",
                    titleFont,
                    darkBrush,
                    new RectangleF(70, 175, 940, 110)
                );
                DrawCenteredText(
                    graphics,
                    "\u4e4b\u5f8c\u4ecd\u53ef\u5728\u8a2d\u5b9a\u4fee\u6539\uff0c\u4e0d\u78ba\u5b9a\u6642\u5efa\u8b70\u9078\u4e2d\u9593\u7a0b\u5ea6",
                    subtitleFont,
                    mutedBrush,
                    new RectangleF(90, 310, 900, 80)
                );
                DrawLevelPanel(
                    graphics,
                    forestBrush,
                    darkBrush,
                    mintBrush,
                    whiteBrush,
                    mutedBrush
                );
                DrawPrimaryButton(
                    graphics,
                    forestBrush,
                    whiteBrush,
                    buttonFont,
                    "\u7e7c\u7e8c"
                );
            }
            else
            {
                DrawCenteredText(
                    graphics,
                    "\u8a2d\u5b9a\u6bcf\u65e5\u76ee\u6a19",
                    titleFont,
                    darkBrush,
                    new RectangleF(70, 175, 940, 110)
                );
                DrawCenteredText(
                    graphics,
                    "\u7dad\u6301\u53ef\u5b8c\u6210\u7684\u4efd\u91cf\uff0c\u6bd4\u5076\u723e\u5927\u91cf\u7df4\u7fd2\u66f4\u6709\u6548",
                    subtitleFont,
                    mutedBrush,
                    new RectangleF(90, 310, 900, 80)
                );
                DrawGoalPanel(
                    graphics,
                    forestBrush,
                    darkBrush,
                    mintBrush,
                    goldBrush,
                    whiteBrush,
                    mutedBrush
                );
                DrawPrimaryButton(
                    graphics,
                    forestBrush,
                    whiteBrush,
                    buttonFont,
                    "\u958b\u59cb\u4eca\u65e5\u7df4\u7fd2"
                );
            }

            using (var footnoteFont = new Font(
                "Microsoft JhengHei UI",
                22,
                FontStyle.Regular
            ))
            {
                DrawCenteredText(
                    graphics,
                    "\u4e0d\u9700\u5e33\u865f \u00b7 \u8cc7\u6599\u53ea\u4fdd\u5b58\u5728\u9019\u53f0\u88dd\u7f6e",
                    footnoteFont,
                    mutedBrush,
                    new RectangleF(80, 1780, 920, 60)
                );
            }
            output.Save(outputPath, ImageFormat.Png);
        }
    }

    private static void DrawExamplesPanel(
        Graphics graphics,
        Brush forestBrush,
        Brush darkBrush,
        Brush mintBrush,
        Brush coralBrush,
        Brush goldBrush,
        Brush whiteBrush,
        Brush mutedBrush
    )
    {
        using (var panel = RoundedRectangle(
            new Rectangle(70, 470, 940, 1010),
            58
        ))
        using (var exampleCard = RoundedRectangle(
            new Rectangle(125, 605, 830, 400),
            36
        ))
        using (var eyebrowFont = new Font(
            "Microsoft JhengHei UI",
            29,
            FontStyle.Bold
        ))
        using (var sentenceFont = new Font(
            "Microsoft JhengHei UI",
            34,
            FontStyle.Bold
        ))
        using (var bodyFont = new Font(
            "Microsoft JhengHei UI",
            25,
            FontStyle.Regular
        ))
        using (var chipFont = new Font(
            "Microsoft JhengHei UI",
            24,
            FontStyle.Bold
        ))
        {
            graphics.FillPath(mintBrush, panel);
            DrawCenteredText(
                graphics,
                "\u6bcf\u5929\u4e00\u5c0f\u6b65",
                eyebrowFont,
                forestBrush,
                new RectangleF(120, 515, 840, 60)
            );
            graphics.FillPath(whiteBrush, exampleCard);
            DrawCenteredText(
                graphics,
                "Small steps help us ____ every day.",
                sentenceFont,
                darkBrush,
                new RectangleF(165, 670, 750, 100)
            );
            DrawCenteredText(
                graphics,
                "\u5c0f\u5c0f\u7684\u6b65\u4f10\u5e6b\u52a9\u6211\u5011\u6bcf\u5929\u53d6\u5f97\u9032\u6b65\u3002",
                bodyFont,
                mutedBrush,
                new RectangleF(165, 805, 750, 70)
            );
            DrawChip(
                graphics,
                "\u586b\u7a7a",
                chipFont,
                forestBrush,
                Color.White,
                165,
                915,
                200
            );
            DrawChip(
                graphics,
                "\u62fc\u5b57",
                chipFont,
                coralBrush,
                Color.White,
                440,
                915,
                200
            );
            DrawChip(
                graphics,
                "\u6392\u5e8f",
                chipFont,
                goldBrush,
                DarkForest,
                715,
                915,
                200
            );
            DrawCenteredText(
                graphics,
                "\u5728\u8a9e\u5883\u4e2d\u4e3b\u52d5\u56de\u60f3\u55ae\u5b57\u8207\u7247\u8a9e",
                sentenceFont,
                darkBrush,
                new RectangleF(130, 1090, 820, 85)
            );
            DrawCenteredText(
                graphics,
                "\u652f\u63f4\u4f8b\u53e5\u97f3\u8a0a\u3001\u63d0\u793a\u8207\u7acb\u5373\u56de\u994b",
                bodyFont,
                mutedBrush,
                new RectangleF(140, 1200, 800, 70)
            );
        }
    }

    private static void DrawLevelPanel(
        Graphics graphics,
        Brush forestBrush,
        Brush darkBrush,
        Brush mintBrush,
        Brush whiteBrush,
        Brush mutedBrush
    )
    {
        DrawLevelCard(
            graphics,
            500,
            "A1\u2013A2",
            "\u521d\u968e",
            "\u80fd\u7406\u89e3\u751f\u6d3b\u4e2d\u7684\u57fa\u672c\u53e5\u5b50",
            false,
            forestBrush,
            darkBrush,
            mintBrush,
            whiteBrush,
            mutedBrush
        );
        DrawLevelCard(
            graphics,
            760,
            "A2\u2013B1",
            "\u4e2d\u968e\u8d77\u6b65",
            "\u80fd\u61c9\u4ed8\u65c5\u884c\u3001\u5b78\u7fd2\u8207\u5de5\u4f5c\u60c5\u5883",
            true,
            forestBrush,
            darkBrush,
            mintBrush,
            whiteBrush,
            mutedBrush
        );
        DrawLevelCard(
            graphics,
            1020,
            "B1\u2013B2",
            "\u4e2d\u9ad8\u968e",
            "\u60f3\u5f37\u5316\u81ea\u7136\u8868\u9054\u8207\u8907\u96dc\u53e5\u578b",
            false,
            forestBrush,
            darkBrush,
            mintBrush,
            whiteBrush,
            mutedBrush
        );
    }

    private static void DrawLevelCard(
        Graphics graphics,
        int y,
        string level,
        string title,
        string description,
        bool selected,
        Brush forestBrush,
        Brush darkBrush,
        Brush mintBrush,
        Brush whiteBrush,
        Brush mutedBrush
    )
    {
        using (var card = RoundedRectangle(
            new Rectangle(95, y, 890, 210),
            34
        ))
        using (var levelPill = RoundedRectangle(
            new Rectangle(135, y + 54, 190, 100),
            24
        ))
        using (var levelFont = new Font(
            "Microsoft JhengHei UI",
            28,
            FontStyle.Bold
        ))
        using (var titleFont = new Font(
            "Microsoft JhengHei UI",
            30,
            FontStyle.Bold
        ))
        using (var bodyFont = new Font(
            "Microsoft JhengHei UI",
            21,
            FontStyle.Regular
        ))
        using (var borderPen = new Pen(Forest, selected ? 7 : 2))
        {
            graphics.FillPath(selected ? mintBrush : whiteBrush, card);
            graphics.DrawPath(borderPen, card);
            graphics.FillPath(selected ? forestBrush : mintBrush, levelPill);
            DrawCenteredText(
                graphics,
                level,
                levelFont,
                selected ? whiteBrush : darkBrush,
                new RectangleF(135, y + 54, 190, 100)
            );
            graphics.DrawString(title, titleFont, darkBrush, 370, y + 45);
            graphics.DrawString(
                description,
                bodyFont,
                mutedBrush,
                new RectangleF(370, y + 100, 550, 70)
            );
        }
    }

    private static void DrawGoalPanel(
        Graphics graphics,
        Brush forestBrush,
        Brush darkBrush,
        Brush mintBrush,
        Brush goldBrush,
        Brush whiteBrush,
        Brush mutedBrush
    )
    {
        using (var countFont = new Font(
            "Microsoft JhengHei UI",
            112,
            FontStyle.Bold
        ))
        using (var labelFont = new Font(
            "Microsoft JhengHei UI",
            31,
            FontStyle.Bold
        ))
        using (var bodyFont = new Font(
            "Microsoft JhengHei UI",
            25,
            FontStyle.Regular
        ))
        using (var sliderPen = new Pen(Color.FromArgb(255, 190, 207, 198), 18))
        using (var activePen = new Pen(Forest, 18))
        using (var infoBrush = new SolidBrush(Color.FromArgb(255, 255, 243, 222)))
        using (var infoPanel = RoundedRectangle(
            new Rectangle(130, 1190, 820, 170),
            34
        ))
        {
            graphics.FillEllipse(mintBrush, 340, 475, 400, 400);
            DrawCenteredText(
                graphics,
                "20",
                countFont,
                forestBrush,
                new RectangleF(340, 540, 400, 160)
            );
            DrawCenteredText(
                graphics,
                "\u984c\uff0f\u5929",
                labelFont,
                darkBrush,
                new RectangleF(340, 700, 400, 70)
            );

            graphics.DrawLine(sliderPen, 180, 1030, 900, 1030);
            graphics.DrawLine(activePen, 180, 1030, 540, 1030);
            graphics.FillEllipse(forestBrush, 510, 1000, 60, 60);
            graphics.DrawString("10 \u984c", bodyFont, mutedBrush, 170, 1080);
            graphics.DrawString("40 \u984c", bodyFont, mutedBrush, 815, 1080);

            graphics.FillPath(infoBrush, infoPanel);
            graphics.FillEllipse(goldBrush, 180, 1235, 80, 80);
            DrawCenteredText(
                graphics,
                "11",
                bodyFont,
                darkBrush,
                new RectangleF(180, 1235, 80, 80)
            );
            graphics.DrawString(
                "\u6bcf\u5929\u7d04 11 \u5206\u9418\u5373\u53ef\u5b8c\u6210",
                labelFont,
                darkBrush,
                300,
                1245
            );
        }
    }

    private static void DrawPrimaryButton(
        Graphics graphics,
        Brush forestBrush,
        Brush whiteBrush,
        Font font,
        string text
    )
    {
        using (var button = RoundedRectangle(
            new Rectangle(115, 1600, 850, 125),
            34
        ))
        {
            graphics.FillPath(forestBrush, button);
            DrawCenteredText(
                graphics,
                text,
                font,
                whiteBrush,
                new RectangleF(115, 1600, 850, 125)
            );
        }
    }

    private static void DrawCenteredText(
        Graphics graphics,
        string text,
        Font font,
        Brush brush,
        RectangleF bounds
    )
    {
        using (var format = new StringFormat())
        {
            format.Alignment = StringAlignment.Center;
            format.LineAlignment = StringAlignment.Center;
            graphics.DrawString(text, font, brush, bounds, format);
        }
    }

    private static void DrawChip(
        Graphics graphics,
        string text,
        Font font,
        Brush background,
        Color foreground,
        int x,
        int y,
        int width
    )
    {
        using (var path = RoundedRectangle(
            new Rectangle(x, y, width, 48),
            24
        ))
        using (var textBrush = new SolidBrush(foreground))
        using (var format = new StringFormat())
        {
            format.Alignment = StringAlignment.Center;
            format.LineAlignment = StringAlignment.Center;
            graphics.FillPath(background, path);
            graphics.DrawString(
                text,
                font,
                textBrush,
                new RectangleF(x, y, width, 48),
                format
            );
        }
    }

    private static GraphicsPath RoundedRectangle(Rectangle bounds, int radius)
    {
        var diameter = radius * 2;
        var path = new GraphicsPath();
        path.AddArc(bounds.X, bounds.Y, diameter, diameter, 180, 90);
        path.AddArc(
            bounds.Right - diameter,
            bounds.Y,
            diameter,
            diameter,
            270,
            90
        );
        path.AddArc(
            bounds.Right - diameter,
            bounds.Bottom - diameter,
            diameter,
            diameter,
            0,
            90
        );
        path.AddArc(
            bounds.X,
            bounds.Bottom - diameter,
            diameter,
            diameter,
            90,
            90
        );
        path.CloseFigure();
        return path;
    }

    private static void SetHighQuality(Graphics graphics)
    {
        graphics.CompositingQuality = CompositingQuality.HighQuality;
        graphics.InterpolationMode = InterpolationMode.HighQualityBicubic;
        graphics.PixelOffsetMode = PixelOffsetMode.HighQuality;
        graphics.SmoothingMode = SmoothingMode.AntiAlias;
        graphics.TextRenderingHint =
            System.Drawing.Text.TextRenderingHint.ClearTypeGridFit;
    }
}
'@

[PlayStoreGraphicsExporter]::Export(
    $resolvedIconPath,
    $resolvedForegroundPath,
    $resolvedOutputDirectory
)
Write-Output 'Google Play graphic assets exported.'
