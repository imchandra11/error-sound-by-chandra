"use strict";
var __createBinding = (this && this.__createBinding) || (Object.create ? (function(o, m, k, k2) {
    if (k2 === undefined) k2 = k;
    var desc = Object.getOwnPropertyDescriptor(m, k);
    if (!desc || ("get" in desc ? !m.__esModule : desc.writable || desc.configurable)) {
      desc = { enumerable: true, get: function() { return m[k]; } };
    }
    Object.defineProperty(o, k2, desc);
}) : (function(o, m, k, k2) {
    if (k2 === undefined) k2 = k;
    o[k2] = m[k];
}));
var __setModuleDefault = (this && this.__setModuleDefault) || (Object.create ? (function(o, v) {
    Object.defineProperty(o, "default", { enumerable: true, value: v });
}) : function(o, v) {
    o["default"] = v;
});
var __importStar = (this && this.__importStar) || (function () {
    var ownKeys = function(o) {
        ownKeys = Object.getOwnPropertyNames || function (o) {
            var ar = [];
            for (var k in o) if (Object.prototype.hasOwnProperty.call(o, k)) ar[ar.length] = k;
            return ar;
        };
        return ownKeys(o);
    };
    return function (mod) {
        if (mod && mod.__esModule) return mod;
        var result = {};
        if (mod != null) for (var k = ownKeys(mod), i = 0; i < k.length; i++) if (k[i] !== "default") __createBinding(result, mod, k[i]);
        __setModuleDefault(result, mod);
        return result;
    };
})();
Object.defineProperty(exports, "__esModule", { value: true });
exports.activate = activate;
exports.deactivate = deactivate;
const vscode = __importStar(require("vscode"));
const path = __importStar(require("path"));
const fs = __importStar(require("fs"));
const os = __importStar(require("os"));
const child_process_1 = require("child_process");
/** Timestamp of the last sound played (for cooldown logic) */
let lastPlayedAt = 0;
/** Currently active audio process (so we can kill overlapping plays) */
let activeProcess = null;
/**
 * Picks a random MP3 file from the extension's media/ directory.
 */
function getRandomSoundFile(extensionPath) {
    const mediaDir = path.join(extensionPath, 'media');
    if (!fs.existsSync(mediaDir)) {
        return null;
    }
    const files = fs.readdirSync(mediaDir).filter(f => f.toLowerCase().endsWith('.mp3'));
    if (files.length === 0) {
        return null;
    }
    const randomIndex = Math.floor(Math.random() * files.length);
    return path.join(mediaDir, files[randomIndex]);
}
/**
 * Plays the given audio file using platform-specific headless commands.
 * No GUI player will open — audio plays silently in the background.
 *
 * - Windows:  PowerShell + WPF MediaPlayer (presentationCore)
 * - macOS:    afplay (built-in, headless)
 * - Linux:    mpg123 (headless CLI player)
 */
function playSound(filePath) {
    // Kill any currently playing sound to avoid overlap
    if (activeProcess) {
        try {
            activeProcess.kill();
        }
        catch {
            // Process may have already exited
        }
        activeProcess = null;
    }
    const platform = os.platform();
    if (platform === 'win32') {
        // Windows: Use PowerShell with WPF MediaPlayer — fully headless, supports MP3
        const fileUrl = `file:///${filePath.replace(/\\/g, '/')}`;
        const psScript = [
            'Add-Type -AssemblyName presentationCore;',
            '$p = New-Object System.Windows.Media.MediaPlayer;',
            `$p.Open([Uri]"${fileUrl}");`,
            '$p.Play();',
            // Wait for media to load, then wait for its actual duration
            'Start-Sleep -Milliseconds 300;',
            'while($p.NaturalDuration.HasTimeSpan -eq $false){ Start-Sleep -Milliseconds 100 };',
            '$dur = $p.NaturalDuration.TimeSpan.TotalMilliseconds;',
            'Start-Sleep -Milliseconds $dur;',
            '$p.Close();',
        ].join(' ');
        activeProcess = (0, child_process_1.spawn)('powershell', [
            '-NoProfile', '-NoLogo', '-WindowStyle', 'Hidden',
            '-Command', psScript,
        ], { stdio: 'ignore' });
    }
    else if (platform === 'darwin') {
        // macOS: afplay is built-in and plays headlessly
        activeProcess = (0, child_process_1.spawn)('afplay', [filePath], { stdio: 'ignore' });
    }
    else {
        // Linux: mpg123 is a common headless CLI MP3 player
        // Fallback order: mpg123 → ffplay (headless) → aplay (wav only)
        activeProcess = (0, child_process_1.spawn)('mpg123', ['-q', filePath], { stdio: 'ignore' });
    }
    if (activeProcess) {
        activeProcess.on('error', (err) => {
            console.warn(`[Error Sound] Audio playback error: ${err.message}`);
            activeProcess = null;
        });
        activeProcess.on('exit', () => {
            activeProcess = null;
        });
    }
}
/**
 * Extension activation — called when VS Code starts (onStartupFinished).
 */
function activate(context) {
    console.log('[Error Sound] Extension "Error-Sound by Chandra" is now active!');
    // -------------------------------------------------------------------
    // 1. Listen for terminal command completions
    // -------------------------------------------------------------------
    const shellListener = vscode.window.onDidEndTerminalShellExecution(event => {
        // Only trigger on non-zero exit codes (command failures)
        if (event.exitCode === undefined || event.exitCode === 0) {
            return;
        }
        // Check if the extension is enabled
        const config = vscode.workspace.getConfiguration('errorSound');
        const enabled = config.get('enabled', true);
        if (!enabled) {
            return;
        }
        // Enforce cooldown to prevent sound spamming
        const cooldownMs = config.get('cooldownMs', 1500);
        const now = Date.now();
        if (now - lastPlayedAt < cooldownMs) {
            return;
        }
        lastPlayedAt = now;
        // Pick and play a random sound
        const soundFile = getRandomSoundFile(context.extensionPath);
        if (soundFile) {
            playSound(soundFile);
            console.log(`[Error Sound] Playing: ${path.basename(soundFile)} (exit code: ${event.exitCode})`);
        }
        else {
            console.warn('[Error Sound] No MP3 files found in media/ directory.');
        }
    });
    // -------------------------------------------------------------------
    // 2. Command: Toggle error sounds on/off
    // -------------------------------------------------------------------
    const toggleCommand = vscode.commands.registerCommand('errorSound.toggle', async () => {
        const config = vscode.workspace.getConfiguration('errorSound');
        const currentValue = config.get('enabled', true);
        await config.update('enabled', !currentValue, vscode.ConfigurationTarget.Global);
        const state = !currentValue ? '🔊 Enabled' : '🔇 Disabled';
        vscode.window.showInformationMessage(`Error Sound: ${state}`);
    });
    // -------------------------------------------------------------------
    // 3. Command: Play a test sound
    // -------------------------------------------------------------------
    const testCommand = vscode.commands.registerCommand('errorSound.testSound', () => {
        const soundFile = getRandomSoundFile(context.extensionPath);
        if (soundFile) {
            playSound(soundFile);
            vscode.window.showInformationMessage(`🔊 Playing: ${path.basename(soundFile)}`);
        }
        else {
            vscode.window.showWarningMessage('Error Sound: No MP3 files found in the media/ directory.');
        }
    });
    // Register all disposables
    context.subscriptions.push(shellListener, toggleCommand, testCommand);
}
/**
 * Extension deactivation — cleanup.
 */
function deactivate() {
    // Kill any playing sound on deactivation
    if (activeProcess) {
        try {
            activeProcess.kill();
        }
        catch {
            // Ignore
        }
        activeProcess = null;
    }
    console.log('[Error Sound] Extension deactivated.');
}
//# sourceMappingURL=extension.js.map