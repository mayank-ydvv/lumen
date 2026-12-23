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
# Empty lines for the heading Lumen draws.
set -g __lumen_gap ''
set -q LUMEN_SI_GAP; and set -g __lumen_gap '\n\n'
set -e LUMEN_SI_GAP
set -g __lumen_ran ''
set -g __lumen_pwd ''
set -g __lumen_venv ''
set -g __lumen_path ''

function __lumen_osc
    printf '\e]%s;n=%s%s\a' $argv[1] $__lumen_nonce "$argv[2]"
end

# Sends the encoded value $argv[2] as field $argv[1], in parts short enough for one marker.
function __lumen_parts
    set -l s "$argv[2]"
    while test (string length -- "$s") -gt 3000
        __lumen_osc 6973 ";$argv[1]="(string sub -l 3000 -- "$s")";more=1"
        set s (string sub -s 3001 -- "$s")
    end
    __lumen_osc 6973 ";$argv[1]=$s"
end

# Commands typed with a leading space are marked but their text is not sent.
function __lumen_preexec --on-event fish_preexec
    set -g __lumen_ran 1
    set -l cmd "$argv[1]"
    if test -z "$cmd"; or string match -qr '^\s' -- "$cmd"
        __lumen_osc '133;C' ''
        return
    end
    set -l t ''
    if test (string length -- "$cmd") -gt 1200
        set cmd (string sub -l 1200 -- "$cmd" | string collect)
        set t ';t=1'
    end
    set -l enc (string escape --style=url -- "$cmd" | string collect)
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
    set -l p (string join : -- $PATH)
    if test "$p" != "$__lumen_path"
        set -g __lumen_path "$p"
        __lumen_parts path (string escape --style=url -- "$p")
    end
    # Function names (fish aliases are functions), not what they do.
    if not set -q __lumen_named
        set -g __lumen_named 1
        set -l names (functions --names | string split , | string trim | string match -r '^[A-Za-z0-9.][A-Za-z0-9._+:-]*$')
        __lumen_parts names (string join , -- $names)
    end
    # Wrapped on the first prompt, after the user's config defined fish_prompt.
    if not functions -q __lumen_orig_prompt
        functions -c fish_prompt __lumen_orig_prompt
        function fish_prompt
            printf '\e]133;A;n=%s\a' $__lumen_nonce
            printf $__lumen_gap
            __lumen_orig_prompt
            printf '\e]133;B;n=%s\a' $__lumen_nonce
        end
    end
end
