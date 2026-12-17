!macro NSIS_HOOK_POSTUNINSTALL
  ; La ruta de instalación y el idioma son datos del programa, no del usuario.
  ; Se borran siempre al desinstalar, aunque se conserven %LOCALAPPDATA%\NexoData.
  ${If} $UpdateMode <> 1
    DeleteRegValue HKCU "Software\Nexo\Nexo" "Installer Language"
    DeleteRegKey HKCU "Software\Nexo\Nexo"
    DeleteRegKey /ifempty HKCU "Software\Nexo"
  ${EndIf}
!macroend
