Set WshShell = CreateObject("WScript.Shell")
Set FSO = CreateObject("Scripting.FileSystemObject")

ScriptDir = FSO.GetParentFolderName(WScript.ScriptFullName)
ProjectDir = FSO.GetParentFolderName(ScriptDir)
EntryFile = ProjectDir & "\src\index.js"

WshShell.CurrentDirectory = ProjectDir
Cmd = "node """ & EntryFile & """"
WshShell.Run Cmd, 0, False
