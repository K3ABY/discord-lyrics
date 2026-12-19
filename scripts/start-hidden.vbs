Set WshShell = CreateObject("WScript.Shell")
Set FSO = CreateObject("Scripting.FileSystemObject")

ScriptDir = FSO.GetParentFolderName(WScript.ScriptFullName)
ProjectDir = FSO.GetParentFolderName(ScriptDir)
EntryFile = ProjectDir & "\src\index.js"
LogFile = ProjectDir & "\app.log"

WshShell.CurrentDirectory = ProjectDir
Cmd = "cmd.exe /c node """ & EntryFile & """ > """ & LogFile & """ 2>&1"
WshShell.Run Cmd, 0, False
