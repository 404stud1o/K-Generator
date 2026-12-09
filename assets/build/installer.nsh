; The K·Generator installer extras: an optional page that offers the vocal
; isolation add-on, downloaded at install time so the base installer stays small.

!include nsDialogs.nsh
!include LogicLib.nsh

; electron-builder compiles this file twice, once for the uninstaller (BUILD_UNINSTALLER).
; Everything below is installer-only; unused variables there would fail the build.
!ifndef BUILD_UNINSTALLER

Var KgAddonCheckbox
Var KgInstallAddon

; The page functions live inside this macro so they are compiled where electron-builder inserts
; the page, after the Modern UI macros (MUI_HEADER_TEXT) exist.
!macro customPageAfterChangeDir
  Page custom KgAddonPageCreate KgAddonPageLeave

Function KgAddonPageCreate
  !insertmacro MUI_HEADER_TEXT "Optional Add-Ons" "Choose extra features to download during setup."
  nsDialogs::Create 1018
  Pop $0
  ${NSD_CreateCheckbox} 0 0 100% 12u "Vocal Isolation Add-On (About 30 MB Download)"
  Pop $KgAddonCheckbox
  ${NSD_Check} $KgAddonCheckbox
  ${NSD_CreateLabel} 0 20u 100% 40u "Separates the singing from the music before words are timed, which makes automatic timing more accurate, and gives you an instrumental track. You can also add it later from inside the app."
  Pop $0
  nsDialogs::Show
FunctionEnd

Function KgAddonPageLeave
  ${NSD_GetState} $KgAddonCheckbox $KgInstallAddon
FunctionEnd
!macroend

!macro customInstall
  ${If} $KgInstallAddon == ${BST_CHECKED}
    CreateDirectory "$INSTDIR\resources\addons"
    inetc::get /CAPTION "Vocal Isolation Add-On" /BANNER "Downloading the vocal isolation model…" "https://github.com/TRvlvr/model_repo/releases/download/all_public_uvr_models/UVR_MDXNET_KARA.onnx" "$INSTDIR\resources\addons\UVR_MDXNET_KARA.onnx" /END
    Pop $0
    ${If} $0 != "OK"
      MessageBox MB_OK|MB_ICONEXCLAMATION "The vocal isolation add-on could not be downloaded ($0). You can download it later from inside The K·Generator."
    ${EndIf}
  ${EndIf}
!macroend

!endif
