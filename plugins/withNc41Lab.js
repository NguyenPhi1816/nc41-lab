const fs = require('fs');
const path = require('path');
const {
  AndroidConfig,
  IOSConfig,
  withAndroidManifest,
  withDangerousMod,
  withXcodeProject,
  createRunOncePlugin,
} = require('expo/config-plugins');

const PLUGIN_NAME = 'with-nc41-lab';
const PLUGIN_VERSION = '1.0.0';

function copyDirectoryRecursiveSync(srcDir, destDir) {
  fs.rmSync(destDir, { recursive: true, force: true });
  fs.mkdirSync(destDir, { recursive: true });

  if (!fs.existsSync(srcDir)) {
    return;
  }

  const entries = fs.readdirSync(srcDir, { withFileTypes: true });
  for (const entry of entries) {
    if (entry.name === '.gitkeep' || entry.name === '.DS_Store') {
      continue;
    }
    const srcPath = path.join(srcDir, entry.name);
    const destPath = path.join(destDir, entry.name);
    if (entry.isDirectory()) {
      copyDirectoryRecursiveSync(srcPath, destPath);
    } else if (entry.isFile()) {
      fs.copyFileSync(srcPath, destPath);
    }
  }
}

function ensureUsesFeature(manifest, attributes) {
  if (!Array.isArray(manifest['uses-feature'])) {
    manifest['uses-feature'] = [];
  }

  const existing = manifest['uses-feature'].find((item) => {
    const attrs = item && item.$;
    if (!attrs) return false;
    if (attributes['android:glEsVersion']) {
      return attrs['android:glEsVersion'] === attributes['android:glEsVersion'];
    }
    if (attributes['android:name']) {
      return attrs['android:name'] === attributes['android:name'];
    }
    return false;
  });

  if (existing) {
    existing.$ = { ...existing.$, ...attributes };
  } else {
    manifest['uses-feature'].push({ $: attributes });
  }
}

function withNc41AndroidManifest(config) {
  return withAndroidManifest(config, (modConfig) => {
    const manifest = modConfig.modResults.manifest;
    const application =
      AndroidConfig.Manifest.getMainApplicationOrThrow(modConfig.modResults);

    application.$['android:largeHeap'] = 'true';

    ensureUsesFeature(manifest, {
      'android:glEsVersion': '0x00030000',
      'android:required': 'true',
    });
    ensureUsesFeature(manifest, {
      'android:name': 'android.hardware.camera',
      'android:required': 'false',
    });
    ensureUsesFeature(manifest, {
      'android:name': 'android.hardware.camera.autofocus',
      'android:required': 'false',
    });
    ensureUsesFeature(manifest, {
      'android:name': 'android.hardware.camera.raw',
      'android:required': 'false',
    });

    return modConfig;
  });
}

function withNc41AndroidLuts(config) {
  return withDangerousMod(config, [
    'android',
    async (modConfig) => {
      const srcDir = path.join(
        modConfig.modRequest.projectRoot,
        'modules',
        'nc41-engine',
        'assets',
        'luts'
      );
      const destDir = path.join(
        modConfig.modRequest.platformProjectRoot,
        'app',
        'src',
        'main',
        'assets',
        'luts'
      );

      copyDirectoryRecursiveSync(srcDir, destDir);
      return modConfig;
    },
  ]);
}

function withNc41IosLuts(config) {
  return withXcodeProject(config, (modConfig) => {
    const projectRoot = modConfig.modRequest.projectRoot;
    const projectName = IOSConfig.XcodeUtils.getProjectName(projectRoot);
    const iosSourceRoot = IOSConfig.Paths.getSourceRoot(projectRoot);

    const srcDir = path.join(
      projectRoot,
      'modules',
      'nc41-engine',
      'assets',
      'luts'
    );
    const destDir = path.join(iosSourceRoot, 'luts');

    copyDirectoryRecursiveSync(srcDir, destDir);

    const project = modConfig.modResults;
    const relativeLutsPath = path.posix.join(projectName, 'luts');

    IOSConfig.XcodeUtils.ensureGroupRecursively(project, 'Resources');

    if (!project.hasFile(relativeLutsPath)) {
      IOSConfig.XcodeUtils.addResourceFileToGroup({
        filepath: relativeLutsPath,
        groupName: 'Resources',
        project,
        isBuildFile: true,
        verbose: false,
      });
    }

    // Ensure Xcode treats the copied luts directory as a blue folder reference
    // so luts/abpy/*.cube preserves its directory hierarchy in the app bundle.
    const fileReferences = project.pbxFileReferenceSection();
    for (const [key, value] of Object.entries(fileReferences)) {
      if (key.endsWith('_comment') || !value || typeof value !== 'object') {
        continue;
      }
      const refPath = String(value.path || '').replace(/^"|"$/g, '');
      if (refPath === relativeLutsPath || refPath === 'luts') {
        value.lastKnownFileType = 'folder';
      }
    }

    return modConfig;
  });
}

const withNc41Lab = (config) => {
  config = withNc41AndroidManifest(config);
  config = withNc41AndroidLuts(config);
  config = withNc41IosLuts(config);
  return config;
};

module.exports = createRunOncePlugin(withNc41Lab, PLUGIN_NAME, PLUGIN_VERSION);
