# Lumen shell integration for fish (3.1+). Lumen adds this file's data folder to
# XDG_DATA_DIRS, so fish loads it from vendor_conf.d; it puts XDG_DATA_DIRS back first.
# It marks where each prompt, command and exit code is; every mark carries this pane's nonce.

if set -q LUMEN_ORIG_XDG_DATA_DIRS
    set -gx XDG_DATA_DIRS $LUMEN_ORIG_XDG_DATA_DIRS
    set -e LUMEN_ORIG_XDG_DATA_DIRS
else
    set -e XDG_DATA_DIRS
end

status is-interactive; or exit 0
set -q __lumen_loaded; and exit 0
set -q LUMEN_SI_NONCE; or exit 0
set -g __lumen_loaded 1
set -g __lumen_nonce $LUMEN_SI_NONCE
set -e LUMEN_SI_NONCE
set -g __lumen_ran ''
set -g __lumen_pwd ''
set -g __lumen_venv ''

function __lumen_osc
    printf '\e]%s;n=%s%s\a' $argv[1] $__lumen_nonce "$argv[2]"
end

# Commands typed with a leading space are marked but their text is not sent.
function __lumen_preexec --on-event fish_preexec
    set -g __lumen_ran 1
    set -l cmd "$argv[1]"
    if test -z "$cmd"; or string match -qr '^\s' -- "$cmd"
        __lumen_osc '133;C' ''
        return
    end
    set -l enc (string escape --style=url -- "$cmd")
    set -l t ''
    if test (string length -- "$enc") -gt 3600
        set enc (string sub -l 3600 -- "$enc" | string replace -r '%[0-9A-Fa-f]?$' '')
        set t ';t=1'
    end
    __lumen_osc '133;C' ";cmd=$enc$t"
end

function __lumen_postexec --on-event fish_postexec
    set -l st $status
    if test -n "$__lumen_ran"
        set -g __lumen_ran ''
        __lumen_osc "133;D;$st" ''
    end
end

function __lumen_prompt --on-event fish_prompt
    if test "$PWD" != "$__lumen_pwd"
        set -g __lumen_pwd $PWD
        __lumen_osc 6973 ";cwd="(string escape --style=url -- "$PWD")
    end
    set -l v "$VIRTUAL_ENV"
    test -z "$v"; and set v "$CONDA_DEFAULT_ENV"
    if test "$v" != "$__lumen_venv"
        set -g __lumen_venv "$v"
        __lumen_osc 6973 ";venv="(string escape --style=url -- "$v")
    end
    # Wrapped on the first prompt, after the user's config defined fish_prompt.
    if not functions -q __lumen_orig_prompt
        functions -c fish_prompt __lumen_orig_prompt
        function fish_prompt
            printf '\e]133;A;n=%s\a' $__lumen_nonce
            __lumen_orig_prompt
            printf '\e]133;B;n=%s\a' $__lumen_nonce
        end
    end
end
