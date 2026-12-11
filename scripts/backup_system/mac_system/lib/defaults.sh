#!/usr/bin/env bash
# lib/defaults.sh — Idempotent defaults helpers (set, import, verify)

STATS_APPLIED=0
STATS_SKIPPED=0
STATS_FAILED=0

# Idempotent scalar setter
# Usage: defaults_set "com.apple.dock" "autohide" "-bool" "true"
defaults_set() {
	local domain="$1" key="$2" type="$3" value="$4"
	local current
	current=$(defaults read "$domain" "$key" 2>/dev/null) || current="__UNSET__"

	# Normalize for comparison
	local expected="$value"
	[[ "$type" == "-bool" && "$value" == "true" ]] && expected="1"
	[[ "$type" == "-bool" && "$value" == "false" ]] && expected="0"

	if [[ "$current" == "$expected" ]]; then
		log_debug "Already set: $domain $key = $value"
		((STATS_SKIPPED++))
		return 0
	fi

	if ! defaults write "$domain" "$key" "$type" "$value"; then
		log_error "Could not write $domain $key"
		((STATS_FAILED += 1))
		return 1
	fi

	# Verify
	local after
	after=$(defaults read "$domain" "$key" 2>/dev/null) || after="__FAILED__"
	if [[ "$after" == "$expected" ]]; then
		log_info "Set: $domain $key = $value"
		((STATS_APPLIED += 1))
		return 0
	else
		log_error "FAILED: $domain $key (expected=$expected, got=$after)"
		((STATS_FAILED++))
		return 1
	fi
}

# Print summary stats
defaults_summary() {
	log_info "Summary: $STATS_APPLIED applied, $STATS_SKIPPED already correct, $STATS_FAILED failed"
}
