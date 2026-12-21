# Lumen: zsh startup shim. Lumen starts zsh with ZDOTDIR pointing at this file's folder, so
# zsh reads this file first. It gives ZDOTDIR back to the user straight away, so the user's
# own .zprofile, .zshrc and .zlogin are read as normal, and loads the user's .zshenv by hand.
# Nothing in the user's dotfiles is changed.

if [[ -n ${LUMEN_ORIG_ZDOTDIR+x} ]]; then
  ZDOTDIR=$LUMEN_ORIG_ZDOTDIR
  unset LUMEN_ORIG_ZDOTDIR
else
  unset ZDOTDIR
fi

if [[ -f ${ZDOTDIR:-$HOME}/.zshenv ]]; then
  builtin source ${ZDOTDIR:-$HOME}/.zshenv
fi

if [[ -o interactive && -n ${LUMEN_SI_NONCE-} ]]; then
  builtin source ${${(%):-%x}:A:h}/lumen.zsh
fi
