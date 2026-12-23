# Lumen shell integration for zsh: marks where each prompt, command and exit code is, and
# reports the folder, Python environment, PATH and alias/function names (for autocomplete).
# Every mark carries this pane's nonce, so printed text can't fake one. Setup waits for the first prompt, after the user's .zshrc.

[[ -n ${__lumen_loaded-} || -z ${LUMEN_SI_NONCE-} ]] && return
typeset -g __lumen_loaded=1 __lumen_nonce=$LUMEN_SI_NONCE
typeset -g __lumen_ran= __lumen_pwd= __lumen_venv= __lumen_ps1= __lumen_path= __lumen_named=
typeset -g __lumen_gap=${LUMEN_SI_GAP:+$'\n\n'}
unset LUMEN_SI_NONCE LUMEN_SI_GAP
typeset -g __lumen_a=$'\e]133;A;n='$__lumen_nonce$'\a' __lumen_b=$'\e]133;B;n='$__lumen_nonce$'\a'

__lumen_osc() { builtin printf '\e]%s;n=%s%s\a' "$1" "$__lumen_nonce" "$2" }

# Percent-encodes $1 byte by byte into REPLY. O(n).
__lumen_enc() {
  emulate -L zsh
  local LC_ALL=C s=$1 out= c
  local -i i
  if [[ $s != *[^A-Za-z0-9._~/:-]* ]]; then REPLY=$s; return; fi
  for (( i = 1; i <= $#s; i++ )); do
    c=$s[i]
    if [[ $c == [A-Za-z0-9._~/:-] ]]; then out+=$c
    else out+=%${(l:2::0:)$(( [##16] #c ))}; fi
  done
  REPLY=$out
}

# The command field of 133;C: at most 1200 bytes, `t=1` when cut.
__lumen_cmd() {
  emulate -L zsh
  local LC_ALL=C s=$1 t=
  if (( $#s > 1200 )); then s=$s[1,1200]; t=';t=1'; fi
  __lumen_enc $s
  REPLY=";cmd=$REPLY$t"
}

# Sends the encoded value $2 as field $1, in parts short enough for one marker.
__lumen_parts() {
  emulate -L zsh
  local s=$2 more=1
  while [[ -n $more ]]; do
    (( $#s > 3000 )) && more=';more=1' || more=
    __lumen_osc 6973 ";$1=$s[1,3000]$more"
    s=$s[3001,-1]
  done
}

# Alias and function names, not what they do; names starting with _ are internal.
__lumen_names() {
  emulate -L zsh
  setopt extendedglob
  local -a all
  all=(${(k)aliases} ${(k)functions})
  __lumen_parts names "${(j:,:)${(@M)all:#[A-Za-z0-9.][A-Za-z0-9._+:-]#}}"
}

# First precmd hook, so $? is still the command's status.
__lumen_first() {
  local st=$?
  if [[ -n $__lumen_ran ]]; then
    __lumen_ran=
    __lumen_osc "133;D;$st"
  fi
}

# Last precmd hook, so prompt themes have already set PS1. The prompt-start mark is printed
# here rather than only put in PS1, so a theme that rewrites PS1 can't drop it. The gap (two
# empty lines for the heading Lumen draws) is in PS1, so it is still there after Ctrl+L.
__lumen_last() {
  emulate -L zsh
  if [[ $PWD != "$__lumen_pwd" ]]; then
    __lumen_pwd=$PWD
    __lumen_enc $PWD
    __lumen_osc 6973 ";cwd=$REPLY"
  fi
  local v=${VIRTUAL_ENV:-${CONDA_DEFAULT_ENV-}}
  if [[ $v != "$__lumen_venv" ]]; then
    __lumen_venv=$v
    __lumen_enc $v
    __lumen_osc 6973 ";venv=$REPLY"
  fi
  if [[ $PATH != "$__lumen_path" ]]; then
    __lumen_path=$PATH
    __lumen_enc $PATH
    __lumen_parts path "$REPLY"
  fi
  if [[ -z $__lumen_named ]]; then
    __lumen_named=1
    __lumen_names
  fi
  if [[ $PS1 != "$__lumen_ps1" ]]; then
    PS1="$PS1%{$__lumen_b%}"
    [[ -n $__lumen_gap ]] && PS1="%{$__lumen_a%}$__lumen_gap$PS1"
    __lumen_ps1=$PS1
  fi
  __lumen_osc '133;A'
}

# Commands typed with a leading space are marked but their text is not sent.
__lumen_preexec() {
  emulate -L zsh
  __lumen_ran=1
  if [[ -z $1 || $1 == [[:space:]]* ]]; then
    __lumen_osc '133;C' ''
  else
    __lumen_cmd "$1"
    __lumen_osc '133;C' "$REPLY"
  fi
  precmd_functions=(__lumen_first ${precmd_functions:#__lumen_first})
  precmd_functions=(${precmd_functions:#__lumen_last} __lumen_last)
}

__lumen_install() {
  add-zsh-hook -d precmd __lumen_install
  add-zsh-hook preexec __lumen_preexec
  precmd_functions=(__lumen_first ${precmd_functions:#__lumen_first})
  precmd_functions=(${precmd_functions:#__lumen_last} __lumen_last)
  __lumen_last
}

autoload -Uz add-zsh-hook
add-zsh-hook precmd __lumen_install
