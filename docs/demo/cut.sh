#!/usr/bin/env bash
# Turns a recorded session into a short GIF. Usage: docs/demo/cut.sh <in.mp4> <out.gif> <segment>...
#   2-9@6     play seconds 2 to 9 at 6 times the speed
#   25+3      hold the frame at second 25 for 3 seconds
#   2-9@6^138 the same, with the top 138 pixels (the Claude Code header) cut off
set -euo pipefail

input="$1"
output="$2"
shift 2

filter=""
labels=""
index=0
for segment in "$@"; do
  top=0
  if [[ "$segment" == *^* ]]; then
    top="${segment#*^}"
    segment="${segment%^*}"
  fi
  if [[ "$segment" == *+* ]]; then
    time="trim=start=${segment%+*}:duration=0.07,setpts=PTS-STARTPTS,tpad=stop_mode=clone:stop_duration=${segment#*+}"
  else
    range="${segment%@*}"
    time="trim=start=${range%-*}:end=${range#*-},setpts=(PTS-STARTPTS)/${segment#*@}"
  fi
  filter+="[0:v]$time,crop=iw:680:0:$top,fps=12[part$index];"
  labels+="[part$index]"
  index=$((index + 1))
done

ffmpeg -v error -y -i "$input" -filter_complex \
  "$filter${labels}concat=n=$index:v=1,split[frames][colors];[colors]palettegen=max_colors=96[palette];[frames][palette]paletteuse=dither=none:diff_mode=rectangle" \
  "$output"
