import Cocoa
import Foundation

final class InstallerWindowController: NSObject, NSApplicationDelegate {
    private var window: NSWindow!
    private var statusLabel: NSTextField!
    private var logView: NSTextView!
    private var installButton: NSButton!
    private var uninstallButton: NSButton!
    private var spinner: NSProgressIndicator!

    private let appVersion = "2.2.0"
    private let helperLabel = "com.quickfx.premiere.helper"
    private let upiaPath = "/Library/Application Support/Adobe/Adobe Desktop Common/RemoteComponents/UPI/UnifiedPluginInstallerAgent/UnifiedPluginInstallerAgent.app/Contents/macOS/UnifiedPluginInstallerAgent"

    func applicationDidFinishLaunching(_ notification: Notification) {
        buildUI()
        NSApp.activate(ignoringOtherApps: true)
    }

    func applicationShouldTerminateAfterLastWindowClosed(_ sender: NSApplication) -> Bool {
        return true
    }

    private func buildUI() {
        let width: CGFloat = 480
        let height: CGFloat = 390
        window = NSWindow(
            contentRect: NSRect(x: 0, y: 0, width: width, height: height),
            styleMask: [.titled, .closable, .miniaturizable],
            backing: .buffered,
            defer: false
        )
        window.title = "QuickFX Installer"
        window.appearance = NSAppearance(named: .darkAqua)
        window.backgroundColor = NSColor(calibratedRed: 0.067, green: 0.075, blue: 0.094, alpha: 1.0)
        window.center()

        let content = window.contentView!

        // Logo image
        let logoView = NSImageView(frame: NSRect(x: 24, y: height - 92, width: 64, height: 64))
        logoView.imageScaling = .scaleProportionallyUpOrDown
        logoView.wantsLayer = true
        logoView.layer?.cornerRadius = 14
        logoView.layer?.masksToBounds = true
        if let logoUrl = Bundle.main.url(forResource: "logo-256", withExtension: "png"),
           let img = NSImage(contentsOf: logoUrl) {
            logoView.image = img
        }
        content.addSubview(logoView)

        // Title
        let titleLabel = NSTextField(labelWithString: "QuickFX v\(appVersion)")
        titleLabel.frame = NSRect(x: 102, y: height - 56, width: 350, height: 28)
        titleLabel.font = NSFont.systemFont(ofSize: 21, weight: .bold)
        titleLabel.textColor = NSColor.white
        content.addSubview(titleLabel)

        // Subtitle
        let subLabel = NSTextField(labelWithString: "Command Palette, Shortcuts & Action Chains for Adobe Premiere Pro")
        subLabel.frame = NSRect(x: 102, y: height - 80, width: 356, height: 18)
        subLabel.font = NSFont.systemFont(ofSize: 12, weight: .regular)
        subLabel.textColor = NSColor(calibratedRed: 0.70, green: 0.75, blue: 0.82, alpha: 1.0)
        content.addSubview(subLabel)

        // Status banner
        statusLabel = NSTextField(labelWithString: "Ready to install QuickFX plugin and background hotkey helper.")
        statusLabel.frame = NSRect(x: 24, y: height - 122, width: width - 48, height: 18)
        statusLabel.font = NSFont.systemFont(ofSize: 12, weight: .medium)
        statusLabel.textColor = NSColor(calibratedRed: 0.58, green: 0.77, blue: 0.99, alpha: 1.0)
        content.addSubview(statusLabel)

        // Log area inside rounded container
        let scroll = NSScrollView(frame: NSRect(x: 24, y: 74, width: width - 48, height: 184))
        scroll.hasVerticalScroller = true
        scroll.borderType = .noBorder
        scroll.wantsLayer = true
        scroll.layer?.cornerRadius = 8
        scroll.layer?.borderWidth = 1
        scroll.layer?.borderColor = NSColor(calibratedRed: 0.18, green: 0.21, blue: 0.28, alpha: 1.0).cgColor
        scroll.backgroundColor = NSColor(calibratedRed: 0.09, green: 0.105, blue: 0.135, alpha: 1.0)

        logView = NSTextView(frame: NSRect(x: 0, y: 0, width: scroll.contentSize.width, height: scroll.contentSize.height))
        logView.isEditable = false
        logView.isSelectable = true
        logView.drawsBackground = true
        logView.backgroundColor = NSColor(calibratedRed: 0.09, green: 0.105, blue: 0.135, alpha: 1.0)
        logView.textColor = NSColor(calibratedRed: 0.84, green: 0.88, blue: 0.94, alpha: 1.0)
        logView.font = NSFont.monospacedSystemFont(ofSize: 11, weight: .regular)
        logView.textContainerInset = NSSize(width: 10, height: 10)
        logView.string =
            "What this installer does:\n" +
            "  1. Installs QuickFXHelper into ~/Library/Application Support/QuickFX\n" +
            "  2. Enables automatic login startup (LaunchAgent)\n" +
            "  3. Installs QuickFX v\(appVersion) into Adobe Premiere Pro\n\n" +
            "Click \"Install QuickFX\" to begin."
        scroll.documentView = logView
        content.addSubview(scroll)

        // Spinner
        spinner = NSProgressIndicator(frame: NSRect(x: 24, y: 26, width: 20, height: 20))
        spinner.style = .spinning
        spinner.controlSize = .small
        spinner.isDisplayedWhenStopped = false
        content.addSubview(spinner)

        // Uninstall button
        uninstallButton = NSButton(title: "Uninstall", target: self, action: #selector(onUninstall))
        uninstallButton.bezelStyle = .rounded
        uninstallButton.frame = NSRect(x: 52, y: 20, width: 96, height: 32)
        content.addSubview(uninstallButton)

        // Quit button
        let quitButton = NSButton(title: "Close", target: self, action: #selector(onClose))
        quitButton.bezelStyle = .rounded
        quitButton.frame = NSRect(x: width - 252, y: 20, width: 84, height: 32)
        content.addSubview(quitButton)

        // Primary Install button
        installButton = NSButton(title: "Install QuickFX", target: self, action: #selector(onInstall))
        installButton.bezelStyle = .rounded
        installButton.keyEquivalent = "\r"
        installButton.frame = NSRect(x: width - 160, y: 20, width: 136, height: 32)
        if #available(macOS 11.0, *) {
            installButton.bezelColor = NSColor(calibratedRed: 0.388, green: 0.400, blue: 0.945, alpha: 1.0)
        }
        content.addSubview(installButton)

        window.makeKeyAndOrderFront(nil)
    }

    private func setBusy(_ busy: Bool) {
        DispatchQueue.main.async {
            self.installButton.isEnabled = !busy
            self.uninstallButton.isEnabled = !busy
            if busy {
                self.spinner.startAnimation(nil)
            } else {
                self.spinner.stopAnimation(nil)
            }
        }
    }

    private func appendLog(_ line: String) {
        DispatchQueue.main.async {
            self.logView.string += (self.logView.string.isEmpty ? "" : "\n") + line
            self.logView.scrollToEndOfDocument(nil)
        }
    }

    private func setStatus(_ text: String, color: NSColor) {
        DispatchQueue.main.async {
            self.statusLabel.stringValue = text
            self.statusLabel.textColor = color
        }
    }

    @discardableResult
    private func runProcess(_ launchPath: String, args: [String]) -> (code: Int32, out: String) {
        let proc = Process()
        proc.executableURL = URL(fileURLWithPath: launchPath)
        proc.arguments = args
        let pipe = Pipe()
        proc.standardOutput = pipe
        proc.standardError = pipe
        do {
            try proc.run()
            let data = pipe.fileHandleForReading.readDataToEndOfFile()
            proc.waitUntilExit()
            let text = String(data: data, encoding: .utf8) ?? ""
            return (proc.terminationStatus, text)
        } catch {
            return (-1, error.localizedDescription)
        }
    }

    @objc private func onClose() {
        NSApp.terminate(nil)
    }

    @objc private func onInstall() {
        setBusy(true)
        DispatchQueue.main.async { self.logView.string = "" }
        setStatus("Installing QuickFX...", color: NSColor(calibratedRed: 0.58, green: 0.77, blue: 0.99, alpha: 1.0))

        DispatchQueue.global(qos: .userInitiated).async {
            let fm = FileManager.default
            let home = fm.homeDirectoryForCurrentUser

            guard let helperSrc = Bundle.main.url(forResource: "QuickFXHelper", withExtension: nil),
                  let ccxSrc = Bundle.main.url(forResource: "QuickFX", withExtension: "ccx") else {
                self.appendLog("[ERROR] Embedded installer resources are missing.")
                self.setStatus("Installation failed: missing resources.", color: NSColor.systemRed)
                self.setBusy(false)
                return
            }

            let supportDir = home.appendingPathComponent("Library/Application Support/QuickFX")
            let helperDest = supportDir.appendingPathComponent("QuickFXHelper")
            let ccxDest = supportDir.appendingPathComponent("QuickFX.ccx")
            let launchAgentsDir = home.appendingPathComponent("Library/LaunchAgents")
            let plistPath = launchAgentsDir.appendingPathComponent("\(self.helperLabel).plist")
            let logPath = home.appendingPathComponent("Library/Logs/QuickFXHelper.log").path
            let uid = getuid()
            let domain = "gui/\(uid)"

            do {
                self.appendLog("[1/3] Installing QuickFXHelper...")
                try fm.createDirectory(at: supportDir, withIntermediateDirectories: true)
                try fm.createDirectory(at: launchAgentsDir, withIntermediateDirectories: true)

                _ = self.runProcess("/bin/launchctl", args: ["bootout", "\(domain)/\(self.helperLabel)"])
                _ = self.runProcess("/usr/bin/pkill", args: ["-f", "QuickFXHelper"])
                Thread.sleep(forTimeInterval: 0.35)

                if fm.fileExists(atPath: helperDest.path) { try fm.removeItem(at: helperDest) }
                try fm.copyItem(at: helperSrc, to: helperDest)
                try fm.setAttributes([.posixPermissions: 0o755], ofItemAtPath: helperDest.path)
                _ = self.runProcess("/usr/bin/xattr", args: ["-d", "com.apple.quarantine", helperDest.path])

                if fm.fileExists(atPath: ccxDest.path) { try fm.removeItem(at: ccxDest) }
                try fm.copyItem(at: ccxSrc, to: ccxDest)
                self.appendLog("      ✓ Installed helper to ~/Library/Application Support/QuickFX")

                self.appendLog("[2/3] Configuring auto-start & launching QuickFXHelper...")
                let plist = """
                <?xml version="1.0" encoding="UTF-8"?>
                <!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
                <plist version="1.0">
                <dict>
                  <key>Label</key>
                  <string>\(self.helperLabel)</string>
                  <key>ProgramArguments</key>
                  <array>
                    <string>\(helperDest.path)</string>
                  </array>
                  <key>RunAtLoad</key>
                  <true/>
                  <key>KeepAlive</key>
                  <true/>
                  <key>StandardOutPath</key>
                  <string>\(logPath)</string>
                  <key>StandardErrorPath</key>
                  <string>\(logPath)</string>
                </dict>
                </plist>
                """
                try plist.write(to: plistPath, atomically: true, encoding: .utf8)

                let boot = self.runProcess("/bin/launchctl", args: ["bootstrap", domain, plistPath.path])
                if boot.code != 0 {
                    _ = self.runProcess("/bin/launchctl", args: ["kickstart", "-k", "\(domain)/\(self.helperLabel)"])
                }
                self.appendLog("      ✓ QuickFXHelper running on http://127.0.0.1:49271")

                self.appendLog("[3/3] Installing QuickFX v\(self.appVersion) into Adobe Premiere Pro...")
                if fm.fileExists(atPath: self.upiaPath) {
                    _ = self.runProcess(self.upiaPath, args: ["--remove", "QuickFX"])
                    let inst = self.runProcess(self.upiaPath, args: ["--install", ccxDest.path])
                    if inst.code == 0 {
                        self.appendLog("      ✓ QuickFX v\(self.appVersion) installed into Premiere Pro!")
                    } else {
                        self.appendLog("      ! UPIA returned status \(inst.code). Opening QuickFX.ccx in Creative Cloud...")
                        _ = self.runProcess("/usr/bin/open", args: [ccxDest.path])
                    }
                } else {
                    self.appendLog("      ! Opening QuickFX.ccx in Creative Cloud Desktop...")
                    _ = self.runProcess("/usr/bin/open", args: [ccxDest.path])
                }

                self.appendLog("")
                self.appendLog("DONE! Restart Adobe Premiere Pro (⌘Q) and open:")
                self.appendLog("Window > UXP Plugins > QuickFX")
                self.setStatus("✓ QuickFX v\(self.appVersion) installed! Restart Premiere Pro.", color: NSColor(calibratedRed: 0.52, green: 0.93, blue: 0.67, alpha: 1.0))
            } catch {
                self.appendLog("[ERROR] \(error.localizedDescription)")
                self.setStatus("Installation failed.", color: NSColor.systemRed)
            }

            self.setBusy(false)
        }
    }

    @objc private func onUninstall() {
        setBusy(true)
        DispatchQueue.main.async { self.logView.string = "" }
        setStatus("Uninstalling QuickFX...", color: NSColor.systemOrange)

        DispatchQueue.global(qos: .userInitiated).async {
            let fm = FileManager.default
            let home = fm.homeDirectoryForCurrentUser
            let supportDir = home.appendingPathComponent("Library/Application Support/QuickFX")
            let plistPath = home.appendingPathComponent("Library/LaunchAgents/\(self.helperLabel).plist")
            let domain = "gui/\(getuid())"

            self.appendLog("Stopping QuickFXHelper...")
            _ = self.runProcess("/bin/launchctl", args: ["bootout", "\(domain)/\(self.helperLabel)"])
            _ = self.runProcess("/usr/bin/pkill", args: ["-f", "QuickFXHelper"])

            if fm.fileExists(atPath: plistPath.path) {
                try? fm.removeItem(at: plistPath)
                self.appendLog("✓ Removed LaunchAgent.")
            }
            if fm.fileExists(atPath: supportDir.path) {
                try? fm.removeItem(at: supportDir)
                self.appendLog("✓ Removed ~/Library/Application Support/QuickFX.")
            }
            if fm.fileExists(atPath: self.upiaPath) {
                _ = self.runProcess(self.upiaPath, args: ["--remove", "QuickFX"])
                self.appendLog("✓ Removed QuickFX plugin from Adobe Premiere Pro.")
            }

            self.appendLog("\nQuickFX has been completely uninstalled.")
            self.setStatus("QuickFX uninstalled.", color: NSColor(calibratedRed: 0.70, green: 0.75, blue: 0.82, alpha: 1.0))
            self.setBusy(false)
        }
    }
}

let app = NSApplication.shared
app.setActivationPolicy(.regular)
let controller = InstallerWindowController()
app.delegate = controller
app.run()
