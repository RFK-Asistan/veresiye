#ifndef Stage
  #error Stage tanimli degil
#endif
#ifndef OutDir
  #error OutDir tanimli degil
#endif
#ifndef AppVersion
  #define AppVersion "1.1.4"
#endif
#ifndef SetupName
  #define SetupName "Veresiye-Kurulum"
#endif

[Setup]
AppId={{8F4C2A91-6D5E-4B7A-9C31-2A6E5F0B7D44}
AppName=Veresiye
AppVersion={#AppVersion}
AppVerName=Veresiye {#AppVersion}
UninstallDisplayName=Veresiye {#AppVersion}
VersionInfoVersion={#AppVersion}
VersionInfoProductVersion={#AppVersion}
UninstallDisplayIcon={app}\assets\veresiye.ico
SetupIconFile=..\assets\veresiye.ico
DefaultDirName={autopf}\Veresiye
DefaultGroupName=Veresiye
DisableProgramGroupPage=yes
OutputDir={#OutDir}
OutputBaseFilename={#SetupName}
Compression=lzma2
SolidCompression=yes
ArchitecturesAllowed=x64compatible
ArchitecturesInstallIn64BitMode=x64compatible
PrivilegesRequired=admin
PrivilegesRequiredOverridesAllowed=commandline
CloseApplications=no
RestartApplications=no
SetupLogging=yes
WizardStyle=modern

[Languages]
Name: "turkish"; MessagesFile: "compiler:Languages\Turkish.isl"

[Types]
Name: "ana"; Description: "Ana Bilgisayar Kurulumu"
Name: "terminal"; Description: "Terminal Bilgisayar Kurulumu"

[Components]
Name: "ana"; Description: "Sunucu"; Types: ana; Flags: fixed
Name: "terminal"; Description: "Terminal"; Types: terminal; Flags: fixed

[Files]
Source: "{#Stage}\src\*"; DestDir: "{app}\src"; Flags: ignoreversion recursesubdirs; Components: ana
Source: "{#Stage}\public\*"; DestDir: "{app}\public"; Flags: ignoreversion recursesubdirs; Components: ana
Source: "{#Stage}\hizmet\VeresiyeHizmet.exe"; DestDir: "{app}\hizmet"; Flags: ignoreversion; Components: ana
Source: "{#Stage}\hizmet\VeresiyeHizmet.cs"; DestDir: "{app}\hizmet"; Flags: ignoreversion; Components: ana
Source: "{#Stage}\hizmet\hizmet.ps1"; DestDir: "{app}\hizmet"; Flags: ignoreversion; Components: ana
Source: "{#Stage}\runtime\node.exe"; DestDir: "{app}\runtime"; Flags: ignoreversion; Components: ana
Source: "{#Stage}\Veresiye.url"; DestDir: "{app}"; Flags: ignoreversion; Components: ana
Source: "{#Stage}\terminal\VeresiyeTerminal.exe"; DestDir: "{app}\terminal"; Flags: ignoreversion; Components: terminal
Source: "{#Stage}\surum.txt"; DestDir: "{app}"; Flags: ignoreversion; Components: ana or terminal
Source: "{#Stage}\assets\veresiye.ico"; DestDir: "{app}\assets"; Flags: ignoreversion; Components: ana or terminal

[Icons]
Name: "{autodesktop}\Veresiye"; Filename: "{app}\Veresiye.url"; IconFilename: "{app}\assets\veresiye.ico"; Components: ana; Check: AnaLinks
Name: "{group}\Veresiye"; Filename: "{app}\Veresiye.url"; IconFilename: "{app}\assets\veresiye.ico"; Components: ana; Check: AnaLinks
Name: "{autodesktop}\Veresiye"; Filename: "{app}\terminal\VeresiyeTerminal.exe"; IconFilename: "{app}\assets\veresiye.ico"; Components: terminal; Check: TerminalLinks
Name: "{group}\Veresiye"; Filename: "{app}\terminal\VeresiyeTerminal.exe"; IconFilename: "{app}\assets\veresiye.ico"; Components: terminal; Check: TerminalLinks

[UninstallRun]
Filename: "{app}\runtime\node.exe"; Parameters: "--disable-warning=ExperimentalWarning src\service-control.js durdur"; WorkingDir: "{app}"; Flags: runhidden waituntilterminated; RunOnceId: "durdur"; Components: ana
Filename: "{app}\runtime\node.exe"; Parameters: "--disable-warning=ExperimentalWarning src\service-control.js kaldir"; WorkingDir: "{app}"; Flags: runhidden waituntilterminated; RunOnceId: "kaldir"; Components: ana

[Code]
var
  StoppedForUpdate: Boolean;
  UpdateFinished: Boolean;

function Isolated: Boolean;
begin
  Result := ExpandConstant('{param:ISOLATED|0}') = '1';
end;

function IsTerminal: Boolean;
begin
  Result := CompareText(WizardSetupType(False), 'terminal') = 0;
end;

function ShouldInstallService: Boolean;
begin
  Result := (not Isolated) and (not IsTerminal);
end;

function LinksAllowed: Boolean;
begin
  Result := not Isolated;
end;

function AnaLinks: Boolean;
begin
  Result := LinksAllowed and (not IsTerminal);
end;

function TerminalLinks: Boolean;
begin
  Result := LinksAllowed and IsTerminal;
end;

procedure AddFirewall;
var
  ResultCode: Integer;
begin
  Exec('netsh.exe', 'advfirewall firewall delete rule name="Veresiye"', '', SW_HIDE, ewWaitUntilTerminated, ResultCode);
  Exec('netsh.exe', 'advfirewall firewall delete rule name="Veresiye Kesif"', '', SW_HIDE, ewWaitUntilTerminated, ResultCode);
  if Exec('netsh.exe', 'advfirewall firewall add rule name="Veresiye" dir=in action=allow protocol=TCP localport=8733 profile=private remoteip=localsubnet', '', SW_HIDE, ewWaitUntilTerminated, ResultCode) then
  begin
    Exec('netsh.exe', 'advfirewall firewall add rule name="Veresiye Kesif" dir=in action=allow protocol=UDP localport=8734 profile=private remoteip=localsubnet', '', SW_HIDE, ewWaitUntilTerminated, ResultCode);
    SaveStringToFile(ExpandConstant('{app}\hizmet\guvenlik-duvari.var'), 'ozel', False);
  end;
end;

function ServiceFailureText(ResultCode: Integer): String;
var
  Note: String;
  Text: AnsiString;
begin
  Result := 'Windows hizmeti kurulamadı. Kurulum tamamlanmış sayılmayacak.';
  Note := ExpandConstant('{app}\hizmet\kur-hata.txt');
  if LoadStringFromFile(Note, Text) then
    Result := Result + #13#10 + Text
  else if ResultCode <> -1 then
    Result := Result + #13#10 + 'Çıkış kodu: ' + IntToStr(ResultCode);
end;

function InstallServiceAndFirewall: Boolean;
var
  ResultCode: Integer;
begin
  Result := False;
  ResultCode := -1;
  if not Exec(ExpandConstant('{app}\runtime\node.exe'), '--disable-warning=ExperimentalWarning src\service-control.js kur', ExpandConstant('{app}'), SW_HIDE, ewWaitUntilTerminated, ResultCode) then
  begin
    MsgBox(ServiceFailureText(ResultCode), mbCriticalError, MB_OK);
    Exit;
  end;
  if ResultCode <> 0 then
  begin
    MsgBox(ServiceFailureText(ResultCode), mbCriticalError, MB_OK);
    Exit;
  end;
  Result := True;
end;

function VersionPiece(const Value: String; Part: Integer): Integer;
var
  Rest: String;
  Piece: String;
  Mark: Integer;
  Index: Integer;
begin
  Rest := Value;
  Result := 0;
  for Index := 1 to Part do
  begin
    Mark := Pos('.', Rest);
    if Mark > 0 then
    begin
      Piece := Copy(Rest, 1, Mark - 1);
      Rest := Copy(Rest, Mark + 1, Length(Rest));
    end
    else
    begin
      Piece := Rest;
      Rest := '';
    end;
    Result := StrToIntDef(Piece, 0);
  end;
end;

function VersionCompare(const Left, Right: String): Integer;
var
  Index, First, Second: Integer;
begin
  Result := 0;
  for Index := 1 to 4 do
  begin
    First := VersionPiece(Left, Index);
    Second := VersionPiece(Right, Index);
    if First > Second then
    begin
      Result := 1;
      Exit;
    end;
    if First < Second then
    begin
      Result := -1;
      Exit;
    end;
  end;
end;

function ServiceOutput(const Command, Target: String): String;
var
  ResultCode: Integer;
  Text: AnsiString;
begin
  Result := '';
  Exec('cmd.exe', '/C ' + Command + ' > "' + Target + '"', '', SW_HIDE, ewWaitUntilTerminated, ResultCode);
  if LoadStringFromFile(Target, Text) then Result := String(Text);
end;

function ServiceQueryText: String;
begin
  Result := ServiceOutput('sc.exe query Veresiye', ExpandConstant('{tmp}\veresiye-query.txt'));
end;

function ServiceConfigText: String;
begin
  Result := ServiceOutput('sc.exe qc Veresiye', ExpandConstant('{tmp}\veresiye-qc.txt'));
end;

function OwnsInstalledService(const ConfigText: String): Boolean;
var
  Text, HostPath, ConfigPath: String;
begin
  Text := AnsiLowerCase(ConfigText);
  HostPath := AnsiLowerCase(ExpandConstant('{app}\hizmet\VeresiyeHizmet.exe'));
  ConfigPath := AnsiLowerCase(ExpandConstant('{app}\hizmet\veresiye.hizmet'));
  Result := (Pos(HostPath, Text) > 0) and (Pos(ConfigPath, Text) > 0);
end;

function MarkerFile: String;
begin
  Result := ExpandConstant('{app}\hizmet\guncelleme.bekliyor');
end;

function WaitForState(const Token: String): Boolean;
var
  Attempt: Integer;
begin
  Result := False;
  for Attempt := 1 to 60 do
  begin
    if Pos(Token, ServiceQueryText) > 0 then
    begin
      Result := True;
      Exit;
    end;
    Sleep(500);
  end;
end;

function StopOwnedService: String;
var
  ResultCode: Integer;
  QueryText: String;
begin
  Result := '';
  QueryText := ServiceQueryText;
  if Pos('1060', QueryText) > 0 then Exit;
  if not OwnsInstalledService(ServiceConfigText) then
  begin
    Result := 'Hizmet bu kuruluma ait değil. Dosyalar değiştirilmedi.';
    Exit;
  end;
  if Pos('STOPPED', QueryText) > 0 then Exit;
  SaveStringToFile(MarkerFile, 'durdu', False);
  Exec('sc.exe', 'stop Veresiye', '', SW_HIDE, ewWaitUntilTerminated, ResultCode);
  if WaitForState('STOPPED') then
  begin
    StoppedForUpdate := True;
    Exit;
  end;
  DeleteFile(MarkerFile);
  Result := 'Hizmet durdurulamadı. Dosyalar değiştirilmedi.';
end;

function UpdatedFilesReady: Boolean;
var
  VersionText: AnsiString;
begin
  Result := FileExists(ExpandConstant('{app}\hizmet\VeresiyeHizmet.exe'))
    and FileExists(ExpandConstant('{app}\runtime\node.exe'))
    and FileExists(ExpandConstant('{app}\src\server.js'))
    and FileExists(ExpandConstant('{app}\src\discover.js'))
    and LoadStringFromFile(ExpandConstant('{app}\surum.txt'), VersionText)
    and (Trim(String(VersionText)) = '{#AppVersion}');
end;

function EnsureServiceRunning: Boolean;
var
  ResultCode: Integer;
begin
  if Pos('RUNNING', ServiceQueryText) = 0 then
    Exec('sc.exe', 'start Veresiye', '', SW_HIDE, ewWaitUntilTerminated, ResultCode);
  Result := WaitForState('RUNNING');
end;

function PrepareToInstall(var NeedsRestart: Boolean): String;
var
  InstalledVersion: String;
  UninstallKey: String;
begin
  Result := '';
  NeedsRestart := False;
  if Isolated then Exit;
  UninstallKey := 'Software\Microsoft\Windows\CurrentVersion\Uninstall\{8F4C2A91-6D5E-4B7A-9C31-2A6E5F0B7D44}_is1';
  if RegQueryStringValue(HKLM, UninstallKey, 'DisplayVersion', InstalledVersion) or RegQueryStringValue(HKCU, UninstallKey, 'DisplayVersion', InstalledVersion) then
  begin
    if VersionCompare(InstalledVersion, '{#AppVersion}') > 0 then
    begin
      Result := 'Kurulu s'#252'r'#252'm daha yeni. Eski s'#252'r'#252'm kurulamaz.';
      Exit;
    end;
  end;
  if IsTerminal then Exit;
  Result := StopOwnedService;
end;

procedure CurStepChanged(CurStep: TSetupStep);
var
  Failure: String;
begin
  if (CurStep <> ssPostInstall) or (not ShouldInstallService) then Exit;
  if not InstallServiceAndFirewall then
    RaiseException('Windows hizmeti kurulamadı. Kurulum tamamlanmış sayılmayacak.');
  if not UpdatedFilesReady then
  begin
    MsgBox('Güncellenen program dosyaları doğrulanamadı. Kurulum tamamlanmış sayılmayacak.', mbCriticalError, MB_OK);
    RaiseException('Güncellenen program dosyaları doğrulanamadı.');
  end;
  if not EnsureServiceRunning then
  begin
    Failure := 'Hizmet başlatılamadı. Program dosyaları yerinde. Veritabanı değiştirilmedi.';
    MsgBox(Failure, mbCriticalError, MB_OK);
    RaiseException(Failure);
  end;
  AddFirewall;
  DeleteFile(MarkerFile);
  UpdateFinished := True;
end;

procedure DeinitializeSetup;
var
  ResultCode: Integer;
begin
  if StoppedForUpdate and (not UpdateFinished) then
    Exec('sc.exe', 'start Veresiye', '', SW_HIDE, ewWaitUntilTerminated, ResultCode);
end;

procedure CurUninstallStepChanged(CurUninstallStep: TUninstallStep);
var
  ResultCode: Integer;
begin
  if (CurUninstallStep = usUninstall) and FileExists(ExpandConstant('{app}\hizmet\guvenlik-duvari.var')) then
  begin
    Exec('netsh.exe', 'advfirewall firewall delete rule name="Veresiye"', '', SW_HIDE, ewWaitUntilTerminated, ResultCode);
    Exec('netsh.exe', 'advfirewall firewall delete rule name="Veresiye Kesif"', '', SW_HIDE, ewWaitUntilTerminated, ResultCode);
  end;
end;
