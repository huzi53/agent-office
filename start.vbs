' Agent Office launcher (the desktop shortcut runs this).
' Starts the server hidden if it isn't already running, then opens the page in the default browser.
Set sh = CreateObject("WScript.Shell")
Set fso = CreateObject("Scripting.FileSystemObject")
dir = fso.GetParentFolderName(WScript.ScriptFullName)

running = False
On Error Resume Next
Set http = CreateObject("MSXML2.ServerXMLHTTP.6.0")
http.setTimeouts 800, 800, 800, 800
http.open "GET", "http://127.0.0.1:4777/", False
http.send
If Err.Number = 0 Then
  If http.Status = 200 Then running = True
End If
On Error GoTo 0

If Not running Then
  node = "C:\Program Files\nodejs\node.exe"
  If Not fso.FileExists(node) Then node = "node" ' fall back to PATH
  sh.CurrentDirectory = dir
  sh.Run """" & node & """ server.js", 0, False ' 0 = no window
  WScript.Sleep 1500
End If

' the Windows Startup shortcut passes /silent: start the server at login without opening a tab
If WScript.Arguments.Count = 0 Then sh.Run "http://localhost:4777"
