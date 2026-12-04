@echo off
rem Remove o registro do helper. Depois remova a extensao do navegador e apague esta pasta.
for %%K in (
  "HKCU\Software\Google\Chrome\NativeMessagingHosts\com.stashall.host"
  "HKCU\Software\BraveSoftware\Brave-Browser\NativeMessagingHosts\com.stashall.host"
  "HKCU\Software\Microsoft\Edge\NativeMessagingHosts\com.stashall.host"
  "HKCU\Software\Chromium\NativeMessagingHosts\com.stashall.host"
  "HKCU\Software\Vivaldi\NativeMessagingHosts\com.stashall.host"
  "HKCU\Software\Mozilla\NativeMessagingHosts\com.stashall.host"
) do reg delete %%K /f >nul 2>&1
echo Helper do StashAll removido. Remova a extensao do navegador e apague esta pasta.
pause
