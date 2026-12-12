// Run from the product checkout alongside the generated starter.
import { execFileSync } from 'node:child_process';
const run = (cwd, program, args) => execFileSync(program, args, { cwd, encoding: 'utf8' }).trim();
const repos = [
  ['.', 'lusil', 'A home for your photography. A local-first, open-source photography publishing platform built with Astro.', 'https://lusil.yeah.ac'],
  ['../lusil-starter', 'lusil-starter', 'Create your own photography website with Lusil and Lusil Studio.', 'https://lusil.yeah.ac/docs/'],
];
for (const [dir, name] of repos) {
  const git = (...args) => run(dir, 'git', args);
  if (git('remote','get-url','origin') !== 'https://github.com/yeah-ac/' + name + '.git' ||
      git('branch','--show-current') !== 'main' || git('status','--porcelain')) throw new Error('Review checkout: ' + dir);
  if (git('ls-files').split('\n').some(path => /(^|\/)(src\/data|public\/(original|small|photography)|\.env|\.lusil)(\/|$)/.test(path))) throw new Error('Unexpected private content in ' + name);
}
if (process.argv[2] !== '--public') throw new Error('Run with --public to create and push the two public repositories.');
run('.', 'gh', ['auth','status','--hostname','github.com']);
for (const [dir, name, description, homepage] of repos) {
  const repo = 'yeah-ac/' + name;
  const gh = (...args) => run(dir, 'gh', args);
  if (gh('repo','list','yeah-ac','--limit','1000','--json','name','--jq','.[].name').split('\n').includes(name)) {
    if (gh('repo','view',repo,'--json','isPrivate','--jq','.isPrivate') !== 'false') throw new Error('Check visibility: ' + repo);
    const refs = run(dir, 'git', ['ls-remote', 'origin']);
    if (refs && !refs.split('\n').includes(run(dir, 'git', ['rev-parse', 'HEAD']) + '\trefs/heads/main'))
      throw new Error('Review existing remote history before pushing ' + repo);
  } else gh('repo','create',repo,'--public','--description',description,'--homepage',homepage);
  run(dir, 'git', ['push','-u','origin','main']);
  gh('repo', 'edit', repo, '--description', description, '--homepage', homepage,
    '--add-topic', 'photography,astro,photo-gallery,portfolio,static-site,local-first,open-source,self-hosted,image-processing', '--default-branch', 'main', '--delete-branch-on-merge',
    ...(name === 'lusil-starter' ? ['--template'] : []));
  console.log('https://github.com/' + repo);
}
