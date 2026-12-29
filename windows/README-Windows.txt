QuickFX v2.2.0 — Windows (Adobe Premiere Pro 25.6+ / 2026)
==========================================================

Встановлення (1 клік, без прав адміністратора та додаткових програм):
1. Розпакуй весь архів QuickFX-Windows.zip у будь-яку папку.
2. Двічі клікни на Install-QuickFX-Windows.bat.
   Скрипт автоматично:
   - скомпілює нативний фоновий QuickFXHelper.exe (через вбудований Windows .NET csc.exe),
   - додасть його в автозапуск Windows і запустить одразу на http://127.0.0.1:49271,
   - встановить плагін QuickFX.ccx в Adobe Premiere Pro.
3. Повністю перезапусти Premiere Pro та відкрий:
   Window > UXP Plugins > QuickFX

Можливості на Windows:
- Прямі хоткеї (Ctrl / Alt / Shift / Win / F1-F20) — активні лише коли Premiere Pro у фокусі
- Автоматичний пошук твоїх збережених .prfpset пресетів (Documents та OneDrive/Documents)
- 40+ команд редагування, Action Chains, Shortcut Profiles
- Stream Deck / PowerToys / HTTP Trigger API (http://127.0.0.1:49271/trigger/<id>)
- Нативні натискання клавіш Premiere Pro (Merlin через Win32 SendInput — працює одразу без налаштувань прав)

Видалення:
Запусти Uninstall-QuickFX-Windows.bat.
