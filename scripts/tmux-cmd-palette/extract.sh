#!/usr/bin/env bash
# extract.sh — emit a TAB-separated plain-text table of prefix-table keybinds.
#
# Columns (tab-separated, no color, no padding):
#   1. key       the bind key token (also hidden col used for parity; e.g. f, C-a, ?)
#   2. tag       CUSTOM | DEFAULT
#   3. key       the bind key token (visible)
#   4. desc      the -N note if present, else "—"
#   5. command   the bound tmux command (whitespace-collapsed), runs to eol
#   6. sortkey   0 for CUSTOM, 1 for DEFAULT (custom rows float to the top)
#
# SELF-UPDATING: this script reads its data live on every invocation.
#   - Bind list + notes come from `tmux list-keys` (the LIVE server), so after
#     `prefix+r` (source-file) the rows reflect the reloaded config.
#   - CUSTOM/DEFAULT classification is derived by parsing tmux.conf ON DISK
#     (see CONF below). Anything you `bind`/`bind-key` in that file is CUSTOM.
#
# CAVEAT (tmux limitation): `source-file` adds/overrides binds but never removes
#   binds you deleted from the config. A deleted-but-still-live bind will show
#   (from list-keys) tagged DEFAULT (it's no longer in the config) until the
#   tmux server is fully restarted.

set -uo pipefail

CONF="${TMUX_CONF:-$HOME/.config/tmux/tmux.conf}"

# --- build the CUSTOM key set by parsing tmux.conf --------------------------
# We only care about prefix-table binds here (the palette is prefix-only), so we
# skip lines that target another table (-T copy-mode-vi, -T root) or root binds
# (-n). For each remaining `bind`/`bind-key` line we extract the key token,
# skipping option flags and their arguments.
CUSTOM_KEYS=()
if [[ -r "$CONF" ]]; then
	while IFS= read -r line; do
		# Strip leading whitespace.
		line="${line#"${line%%[![:space:]]*}"}"
		# Only bind / bind-key lines.
		[[ "$line" == bind\ * || "$line" == bind-key\ * ]] || continue
		# Skip non-prefix tables and root binds.
		[[ "$line" == *"-T copy-mode-vi"* ]] && continue
		[[ "$line" == *"-T root"* ]] && continue
		# `-n` means root table (no prefix). Detect it as a standalone token.
		case " $line " in *" -n "*) continue ;; esac

		# Find the key token WITHOUT evaluating the command tail (which may be
		# a multi-line / unbalanced-quote value). Walk tokens left-to-right,
		# consuming flags (and their arguments) until the first bare token —
		# that is the key. We handle the -N "quoted note" case specially since
		# the note can contain spaces.
		rest="${line#bind-key }"
		[[ "$rest" == "$line" ]] && rest="${line#bind }"
		rest="${rest#"${rest%%[![:space:]]*}"}" # ltrim

		key=""
		while [[ -n "$rest" ]]; do
			tok="${rest%%[[:space:]]*}"
			case "$tok" in
			-N | -T)
				# drop flag
				rest="${rest#"$tok"}"
				rest="${rest#"${rest%%[![:space:]]*}"}"
				# drop its argument (handle a quoted argument with spaces)
				case "$rest" in
				\"*)
					rest="${rest#\"}"
					rest="${rest#*\"}"
					;;
				\'*)
					rest="${rest#\'}"
					rest="${rest#*\'}"
					;;
				*) rest="${rest#"${rest%%[[:space:]]*}"}" ;;
				esac
				rest="${rest#"${rest%%[![:space:]]*}"}"
				continue
				;;
			-*)
				rest="${rest#"$tok"}"
				rest="${rest#"${rest%%[![:space:]]*}"}"
				continue
				;;
			*)
				# first bare token is the key; strip surrounding quotes
				key="$tok"
				key="${key#\"}"
				key="${key%\"}"
				key="${key#\'}"
				key="${key%\'}"
				break
				;;
			esac
		done
		[[ -n "$key" ]] && CUSTOM_KEYS+=("$key")
	done <"$CONF"
fi

# --- pass A: KEY -> COMMAND from live server --------------------------------
# `tmux list-keys -T prefix` prints: bind-key -T prefix <KEY> <COMMAND...>
ORDER=()
COMMAND_KEYS=()
COMMANDS=()
while IFS= read -r line; do
	# Strip the fixed prefix "bind-key    -T prefix ".
	rest="${line#bind-key}"
	rest="${rest#"${rest%%[![:space:]]*}"}" # ltrim
	rest="${rest#-T prefix}"
	rest="${rest#"${rest%%[![:space:]]*}"}" # ltrim
	# Now rest = "<KEY> <COMMAND...>". KEY is the first whitespace-delimited
	# token (tmux escapes special keys like \" \# \$ so they contain no space).
	key="${rest%%[[:space:]]*}"
	cmd="${rest#"$key"}"
	cmd="${cmd#"${cmd%%[![:space:]]*}"}" # ltrim command
	[[ -z "$key" ]] && continue
	# Unescape the tmux-escaped key tokens for matching against config + display.
	ukey="$key"
	case "$key" in
	'\"') ukey='"' ;;
	'\#') ukey='#' ;;
	'\$') ukey='$' ;;
	'\%') ukey='%' ;;
	"\\'") ukey="'" ;;
	'\;') ukey=';' ;;
	'\~') ukey='~' ;;
	esac
	# collapse internal whitespace/newlines/tabs in command to single spaces
	cmd="${cmd//$'\t'/ }"
	cmd="${cmd//$'\n'/ }"
	while [[ "$cmd" == *"  "* ]]; do cmd="${cmd//  / }"; done
	ORDER+=("$ukey")
	command_index=-1
	for ((i = 0; i < ${#COMMAND_KEYS[@]}; i++)); do
		if [[ "${COMMAND_KEYS[$i]}" == "$ukey" ]]; then
			command_index=$i
			break
		fi
	done
	if ((command_index < 0)); then
		COMMAND_KEYS+=("$ukey")
		COMMANDS+=("$cmd")
	else
		COMMANDS[$command_index]="$cmd"
	fi
done < <(tmux list-keys -T prefix 2>/dev/null)

# --- pass B: KEY -> NOTE (description) from live server ----------------------
# `tmux list-keys -N -T prefix` prints: <KEY>\t<NOTE>  (tab/space separated;
# tmux pads with spaces). Note may be absent (falls back to the command text).
NOTE_KEYS=()
NOTES=()
while IFS= read -r line; do
	line="${line#"${line%%[![:space:]]*}"}"
	[[ -z "$line" ]] && continue
	key="${line%%[[:space:]]*}"
	note="${line#"$key"}"
	note="${note#"${note%%[![:space:]]*}"}" # ltrim
	ukey="$key"
	case "$key" in
	'\"') ukey='"' ;;
	'\#') ukey='#' ;;
	'\$') ukey='$' ;;
	'\%') ukey='%' ;;
	"\\'") ukey="'" ;;
	'\;') ukey=';' ;;
	'\~') ukey='~' ;;
	esac
	note="${note//$'\t'/ }"
	note="${note//$'\n'/ }"
	NOTE_KEYS+=("$ukey")
	NOTES+=("$note")
done < <(tmux list-keys -N -P "" -T prefix 2>/dev/null)

# --- emit rows --------------------------------------------------------------
for ((i = 0; i < ${#ORDER[@]}; i++)); do
	key="${ORDER[$i]}"
	cmd=""
	for ((j = 0; j < ${#COMMAND_KEYS[@]}; j++)); do
		if [[ "${COMMAND_KEYS[$j]}" == "$key" ]]; then
			cmd="${COMMANDS[$j]}"
			break
		fi
	done
	note=""
	for ((j = 0; j < ${#NOTE_KEYS[@]}; j++)); do
		if [[ "${NOTE_KEYS[$j]}" == "$key" ]]; then
			note="${NOTES[$j]}"
			break
		fi
	done

	# A note is "real" only if it differs from the raw command (tmux -N falls
	# back to printing the command when no note is set).
	desc="—"
	if [[ -n "$note" && "$note" != "$cmd" ]]; then
		desc="$note"
	fi

	is_custom=0
	for ((j = 0; j < ${#CUSTOM_KEYS[@]}; j++)); do
		if [[ "${CUSTOM_KEYS[$j]}" == "$key" ]]; then
			is_custom=1
			break
		fi
	done
	if ((is_custom)); then
		tag="CUSTOM"
		sortkey=0
	else
		tag="DEFAULT"
		sortkey=1
	fi

	# sanitize
	dkey="${key//$'\t'/ }"
	dkey="${dkey//$'\n'/ }"
	desc="${desc//$'\t'/ }"
	desc="${desc//$'\n'/ }"

	printf '%s\t%s\t%s\t%s\t%s\t%s\n' "$dkey" "$tag" "$dkey" "$desc" "$cmd" "$sortkey"
done
