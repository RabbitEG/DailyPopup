Option Explicit
Dim fso, shell, root, nodeFile, nodePath, mode, command
Set fso = CreateObject("Scripting.FileSystemObject")
Set shell = CreateObject("WScript.Shell")
root = fso.GetParentFolderName(WScript.ScriptFullName)
nodeFile = fso.BuildPath(root, ".local\node-path.txt")
If Not fso.FileExists(nodeFile) Then
  MsgBox "Please run scripts\Install-Startup.ps1 first. See README.md.", 48, "DailyPopup"
  WScript.Quit 1
End If
nodePath = Trim(fso.OpenTextFile(nodeFile, 1, False, -1).ReadAll)
mode = "open"
If WScript.Arguments.Count > 0 Then
  If WScript.Arguments(0) = "startup" Then mode = "startup"
End If
shell.CurrentDirectory = root
command = Chr(34) & nodePath & Chr(34) & " " & Chr(34) & fso.BuildPath(root, "app\main.mjs") & Chr(34) & " --" & mode
shell.Run command, 0, False
