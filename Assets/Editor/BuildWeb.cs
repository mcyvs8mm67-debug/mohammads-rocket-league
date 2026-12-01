using System;
using System.IO;
using UnityEditor;
using UnityEditor.Build.Reporting;
using UnityEngine;

namespace MohammadsRocketLeague
{
    public static class BuildWeb
    {
        public static void BuildWebGL()
        {
            string outputPath = GetOutputPath();
            Directory.CreateDirectory(Path.GetDirectoryName(outputPath));
            PlayerSettings.WebGL.compressionFormat = WebGLCompressionFormat.Disabled;

            BuildReport report = BuildPipeline.BuildPlayer(new BuildPlayerOptions
            {
                scenes = new[] { "Assets/Scenes/Arena.unity" },
                locationPathName = outputPath,
                target = BuildTarget.WebGL,
                options = BuildOptions.None
            });

            if (report.summary.result != BuildResult.Succeeded)
                throw new Exception("WebGL build failed: " + report.summary.result);

            Debug.Log("WebGL build created at " + outputPath);
        }

        private static string GetOutputPath()
        {
            string[] args = Environment.GetCommandLineArgs();
            for (int i = 0; i < args.Length - 1; i++)
            {
                if (args[i] == "-buildOutput")
                    return Path.GetFullPath(args[i + 1]);
            }

            return Path.GetFullPath(Path.Combine("Builds", "WebGL"));
        }
    }
}
