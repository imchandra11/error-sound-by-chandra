import * as vscode from 'vscode';
import * as path from 'path';
import * as fs from 'fs';
import * as os from 'os';
import { spawn, ChildProcess } from 'child_process';

/** Timestamp of the last sound played (for cooldown logic) */
let lastPlayedAt = 0;

/** Currently active audio process (so we can kill overlapping plays) */
let activeProcess: ChildProcess | null = null;

/**
 * Picks a random MP3 file from the extension's media/ directory.
 */
function getRandomSoundFile(extensionPath: string): string | null {
    const mediaDir = path.join(extensionPath, 'media');

    if (!fs.existsSync(mediaDir)) {
        return null;
    }

    const files = fs.readdirSync(mediaDir).filter(f =>
        f.toLowerCase().endsWith('.mp3')
    );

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
function playSound(filePath: string): void {
    // Kill any currently playing sound to avoid overlap
    if (activeProcess) {
        try {
            activeProcess.kill();
        } catch {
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

        activeProcess = spawn('powershell', [
            '-NoProfile', '-NoLogo', '-WindowStyle', 'Hidden',
            '-Command', psScript,
        ], { stdio: 'ignore' });

    } else if (platform === 'darwin') {
        // macOS: afplay is built-in and plays headlessly
        activeProcess = spawn('afplay', [filePath], { stdio: 'ignore' });

    } else {
        // Linux: mpg123 is a common headless CLI MP3 player
        // Fallback order: mpg123 → ffplay (headless) → aplay (wav only)
        activeProcess = spawn('mpg123', ['-q', filePath], { stdio: 'ignore' });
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
export function activate(context: vscode.ExtensionContext): void {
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
        const enabled = config.get<boolean>('enabled', true);
        if (!enabled) {
            return;
        }

        // Enforce cooldown to prevent sound spamming
        const cooldownMs = config.get<number>('cooldownMs', 1500);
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
        } else {
            console.warn('[Error Sound] No MP3 files found in media/ directory.');
        }
    });

    // -------------------------------------------------------------------
    // 2. Command: Toggle error sounds on/off
    // -------------------------------------------------------------------
    const toggleCommand = vscode.commands.registerCommand('errorSound.toggle', async () => {
        const config = vscode.workspace.getConfiguration('errorSound');
        const currentValue = config.get<boolean>('enabled', true);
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
            vscode.window.showInformationMessage(
                `🔊 Playing: ${path.basename(soundFile)}`
            );
        } else {
            vscode.window.showWarningMessage(
                'Error Sound: No MP3 files found in the media/ directory.'
            );
        }
    });

    // Register all disposables
    context.subscriptions.push(shellListener, toggleCommand, testCommand);
}

/**
 * Extension deactivation — cleanup.
 */
export function deactivate(): void {
    // Kill any playing sound on deactivation
    if (activeProcess) {
        try {
            activeProcess.kill();
        } catch {
            // Ignore
        }
        activeProcess = null;
    }
    console.log('[Error Sound] Extension deactivated.');
}
