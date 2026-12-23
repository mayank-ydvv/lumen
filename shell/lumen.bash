# Lumen shell integration for bash (3.2+). Lumen starts bash with --init-file pointing here,
# so this file stands in for the usual startup files: it loads the user's own first (the
# login files when Lumen asked for a login shell), then marks where each prompt, command and
# exit code is. Every mark carries this pane's nonce, so printed text can't fake one.

if [ -n "${LUMEN_BASH_LOGIN-}" ]; then
  unset LUMEN_BASH_LOGIN
  [ -r /etc/profile ] && . /etc/profile
  if [ -r ~/.bash_profile ]; then . ~/.bash_profile
  elif [ -r ~/.bash_login ]; then . ~/.bash_login
  elif [ -r ~/.profile ]; then . ~/.profile
  fi
else
  [ -r /etc/bash.bashrc ] && . /etc/bash.bashrc
  [ -r ~/.bashrc ] && . ~/.bashrc
fi

if [[ $- == *i* && -n ${LUMEN_SI_NONCE-} && -z ${__lumen_loaded-} ]]; then
__lumen_loaded=1
__lumen_nonce=$LUMEN_SI_NONCE
__lumen_gap=${LUMEN_SI_GAP:+$'\n\n'} # empty lines for the heading Lumen draws
unset LUMEN_SI_NONCE LUMEN_SI_GAP
__lumen_ran= __lumen_ready= __lumen_pwd= __lumen_venv= __lumen_ps1= __lumen_r= __lumen_path= __lumen_named=
__lumen_a=$'\033]133;A;n='$__lumen_nonce$'\007'
__lumen_b=$'\033]133;B;n='$__lumen_nonce$'\007'
__lumen_nl=$'\n'
__lumen_hist_re='^[[:space:]]*[0-9]+[*]?[[:space:]][[:space:]](.*)$'

__lumen_osc() { builtin printf '\033]%s;n=%s%s\007' "$1" "$__lumen_nonce" "$2"; }

# Percent-encodes $1 byte by byte into __lumen_r. O(n).
__lumen_enc() {
  local LC_ALL=C s=$1 i c v out=
  if [[ $s != *[!A-Za-z0-9._~/:-]* ]]; then __lumen_r=$s; return; fi
  for (( i = 0; i < ${#s}; i++ )); do
    c=${s:i:1}
    case $c in
      [A-Za-z0-9._~/:-]) out+=$c ;;
      *)
        builtin printf -v v '%d' "'$c"
        if (( v < 0 )); then v=$(( v + 256 )); fi
        builtin printf -v c '%%%02X' "$v"
        out+=$c
        ;;
    esac
  done
  __lumen_r=$out
}

# Sends the encoded value $2 as field $1, in parts short enough for one marker.
__lumen_parts() {
  local s=$2 more=1
  while [[ -n $more ]]; do
    if (( ${#s} > 3000 )); then more=';more=1'; else more=; fi
    __lumen_osc 6973 ";$1=${s:0:3000}$more"
    s=${s:3000}
  done
}

# Alias and function names, not what they do; names starting with _ are internal.
__lumen_names() {
  local n names=
  while IFS= read -r n; do
    case $n in
      _*|*[!A-Za-z0-9._+:-]*) ;;
      *) names+=$n, ;;
    esac
  done <<< "$(builtin compgen -A alias -A function)"
  __lumen_parts names "$names"
}

# The newest history entry. A command typed with a leading space (ignorespace) or a repeat
# (ignoredups) is not added, so the entry is unchanged: then no command text is sent.
__lumen_hist_last=$(HISTTIMEFORMAT= builtin history 1)

__lumen_preexec() {
  local cur cmd= t=
  cur=$(HISTTIMEFORMAT= builtin history 1)
  if [[ $cur != "$__lumen_hist_last" ]]; then
    __lumen_hist_last=$cur
    if [[ $cur =~ $__lumen_hist_re ]]; then cmd=${BASH_REMATCH[1]}; fi
  fi
  __lumen_ran=1
  if [[ -z $cmd || $cmd == [[:space:]]* ]]; then
    __lumen_osc '133;C' ''
    return
  fi
  local LC_ALL=C
  if (( ${#cmd} > 1200 )); then cmd=${cmd:0:1200}; t=';t=1'; fi
  __lumen_enc "$cmd"
  __lumen_osc '133;C' ";cmd=$__lumen_r$t"
}

__lumen_prompt_start() {
  local st=$?
  __lumen_ready= # an empty line ran nothing: the rest of PROMPT_COMMAND isn't a command
  if [[ -n $__lumen_ran ]]; then
    __lumen_ran=
    __lumen_osc "133;D;$st"
  fi
}

__lumen_prompt_end() {
  if [[ $PWD != "$__lumen_pwd" ]]; then
    __lumen_pwd=$PWD
    __lumen_enc "$PWD"
    __lumen_osc 6973 ";cwd=$__lumen_r"
  fi
  local v=${VIRTUAL_ENV:-${CONDA_DEFAULT_ENV-}}
  if [[ $v != "$__lumen_venv" ]]; then
    __lumen_venv=$v
    __lumen_enc "$v"
    __lumen_osc 6973 ";venv=$__lumen_r"
  fi
  if [[ $PATH != "$__lumen_path" ]]; then
    __lumen_path=$PATH
    __lumen_enc "$PATH"
    __lumen_parts path "$__lumen_r"
  fi
  if [[ -z $__lumen_named ]]; then
    __lumen_named=1
    __lumen_names
  fi
  if [[ $PS1 != "$__lumen_ps1" ]]; then
    PS1="\[$__lumen_a\]$__lumen_gap$PS1\[$__lumen_b\]"
    __lumen_ps1=$PS1
  fi
  __lumen_ready=1
}

# DEBUG trap: the first command after a prompt is the one the user typed.
__lumen_debug() {
  [[ -n ${COMP_LINE-} || -z $__lumen_ready ]] && return
  [[ $BASH_COMMAND == __lumen_prompt_start* ]] && return
  __lumen_ready=
  __lumen_preexec
}

if [[ -n ${bash_preexec_imported-}${__bp_imported-} ]]; then
  # bash-preexec owns the DEBUG trap and PROMPT_COMMAND: join it instead.
  __lumen_bp_precmd() { __lumen_prompt_start; __lumen_prompt_end; }
  precmd_functions=(__lumen_bp_precmd "${precmd_functions[@]}")
  preexec_functions+=(__lumen_preexec)
else
  __lumen_user_debug=
  __lumen_capture() { __lumen_user_debug=$1; }
  __lumen_t=$(trap -p DEBUG)
  if [[ -n $__lumen_t ]]; then eval "__lumen_capture ${__lumen_t#trap -- }"; fi
  unset __lumen_t
  # The user's own DEBUG trap runs first, with $_ and $? untouched.
  trap -- "${__lumen_user_debug:+$__lumen_user_debug$__lumen_nl}__lumen_debug" DEBUG
  if [[ $(declare -p PROMPT_COMMAND 2>/dev/null) == "declare -a"* ]]; then
    PROMPT_COMMAND=(__lumen_prompt_start "${PROMPT_COMMAND[@]}" __lumen_prompt_end)
  else
    PROMPT_COMMAND="__lumen_prompt_start${PROMPT_COMMAND:+$__lumen_nl$PROMPT_COMMAND}${__lumen_nl}__lumen_prompt_end"
  fi
fi
fi
