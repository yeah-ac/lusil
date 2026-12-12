// Run explicitly after the owner's first push.
import { execFileSync } from 'node:child_process';
const repo = 'yeah-ac/lusil-starter';
const gh = (...args) => execFileSync('gh', args, { encoding: 'utf8' }).trim();
gh('repo', 'edit', repo, '--template');
if (gh('api', 'repos/' + repo, '--jq', '.is_template') !== 'true') throw new Error('Template setting was not applied');
console.log('https://github.com/' + repo + '/generate');
