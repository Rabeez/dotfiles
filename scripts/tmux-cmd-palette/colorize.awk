#!/usr/bin/env awk -f
# colorize.awk — read TSV from extract.sh, emit padded + ANSI-colored TSV.
#
# Input columns (tab-separated):
#   1 key(hidden)  2 tag  3 key  4 desc  5 command  6 sortkey
#
# Output columns (tab-separated, same order):
#   key(hidden) | colored-padded tag | colored-padded key |
#   colored-padded desc | colored command | sortkey
#
# Rules:
#   - Padding is applied to plain text BEFORE ANSI wrapping (byte-safe).
#   - Palette selected via env var THEME (dark|light); defaults to dark.
#   - Command is NOT padded (last visible column, allow it to run to eol).
#   - If env var HEADER_FILE is set, a plain-text (colored) header string is
#     written to that path, padded to the same column widths as the data.
#     The header is joined with two spaces (matching fzf --with-nth spacing)
#     so it aligns visually with `--with-nth='{2}  {3}  {4}  {5}'`.

BEGIN {
	FS = "\t"; OFS = "\t"

	theme = ENVIRON["THEME"]
	if (theme == "") theme = "dark"

	if (theme == "light") {
		# catppuccin latte
		C_mauve    = rgb(136,  57, 239)
		C_red      = rgb(210,  15,  57)
		C_peach    = rgb(254, 100,  11)
		C_green    = rgb( 64, 160,  43)
		C_yellow   = rgb(223, 142,  29)
		C_blue     = rgb( 30, 102, 245)
		C_sapphire = rgb( 32, 159, 181)
		C_teal     = rgb( 23, 146, 153)
		C_text     = rgb( 76,  79, 105)
		C_subtext1 = rgb( 92,  95, 119)
		C_overlay0 = rgb(156, 160, 176)
	} else {
		# catppuccin mocha
		C_mauve    = rgb(203, 166, 247)
		C_red      = rgb(243, 139, 168)
		C_peach    = rgb(250, 179, 135)
		C_green    = rgb(166, 227, 161)
		C_yellow   = rgb(249, 226, 175)
		C_blue     = rgb(137, 180, 250)
		C_sapphire = rgb(116, 199, 236)
		C_teal     = rgb(148, 226, 213)
		C_text     = rgb(205, 214, 244)
		C_subtext1 = rgb(186, 194, 222)
		C_overlay0 = rgb(108, 112, 134)
	}
	RESET = "\033[0m"

	# Header labels
	H_TAG  = "TYPE"
	H_KEY  = "KEY"
	H_DESC = "DESCRIPTION"
	H_CMD  = "COMMAND"

	n = 0
	max_tag  = length(H_TAG)
	max_key  = length(H_KEY)
	max_desc = length(H_DESC)

	header_file = ENVIRON["HEADER_FILE"]
}

function rgb(r, g, b,   s) {
	s = sprintf("\033[38;2;%d;%d;%dm", r, g, b)
	return s
}

function color_for_tag(t) {
	if (t == "CUSTOM")  return C_mauve
	if (t == "DEFAULT") return C_overlay0
	return C_overlay0
}

function pad(str, width,   k) {
	k = width - length(str)
	if (k <= 0) return str
	return str sprintf("%*s", k, "")
}

{
	n++
	pane[n] = $1
	tag[n]  = $2
	key[n]  = $3
	desc[n] = $4
	cmd[n]  = $5
	sk[n]   = $6

	if (length($2) > max_tag)  max_tag  = length($2)
	if (length($3) > max_key)  max_key  = length($3)
	if (length($4) > max_desc) max_desc = length($4)
}

END {
	# Emit header (padded + colored) to HEADER_FILE if requested.
	if (header_file != "") {
		h = C_overlay0 pad(H_TAG,  max_tag)  RESET "  " \
		    C_overlay0 pad(H_KEY,  max_key)  RESET "  " \
		    C_overlay0 H_DESC                RESET
		print h > header_file
	}

	for (i = 1; i <= n; i++) {
		g = color_for_tag(tag[i]) pad(tag[i], max_tag) RESET
		k = C_peach    pad(key[i],  max_key)  RESET
		d = C_text     pad(desc[i], max_desc) RESET
		c = C_teal     cmd[i]                 RESET

		# Two tab-separated fields:
		#   field1 = TAG + KEY + DESCRIPTION (padded, 2-space joined) — the only
		#            displayed + searched field (fzf --with-nth=1)
		#   field2 = COMMAND (hidden; kept for reference / possible future use)
		# fzf cannot display a field without also searching it, so the noisy
		# COMMAND column is deliberately hidden: this keeps fuzzy ranking scoped
		# to TAG/KEY/DESC, so whole-word description matches rank correctly.
		# --ansi strips color codes before matching.
		printf "%s  %s  %s\t%s\n", g, k, d, c
	}
}
