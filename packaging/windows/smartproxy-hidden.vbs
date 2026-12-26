' Runs smartproxy.cmd without a console window. Usage: wscript smartproxy-hidden.vbs <start|watchdog|open|restore>
' "start" runs "restore" first (and waits), so a crash, power loss or reboot never leaves a stale proxy behind.
Option Explicit
Dim sh, fso, bin, cmd, verb
Set sh = CreateObject("WScript.Shell")
Set fso = CreateObject("Scripting.FileSystemObject")
bin = fso.GetParentFolderName(WScript.ScriptFullName)
cmd = """" & bin & "\smartproxy.cmd"""
If WScript.Arguments.Count = 0 Then WScript.Quit 64
verb = WScript.Arguments(0)
Select Case verb
  Case "start"
    sh.Run cmd & " restore", 0, True
    sh.Run cmd & " start", 0, False
  Case "watchdog", "open", "restore"
    sh.Run cmd & " " & verb, 0, False
  Case Else
    WScript.Quit 64
End Select
