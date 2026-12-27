# Security Policy

## Supported versions

Only the latest release of lastcopy receives security fixes. Older versions are not patched; upgrade to the most recent release.

## Reporting a vulnerability

Please do not open a public issue for security problems.

Report vulnerabilities through GitHub private vulnerability reporting on this repository: go to the **Security** tab and choose **Report a vulnerability**. This keeps the report private between you and the maintainers until a fix is available.

Include:

- the lastcopy version (`lastcopy --version`) and Node.js version
- the steps or input needed to reproduce the issue
- the impact you expect

You can expect an acknowledgement within a few business days. Confirmed issues are fixed in a new release, and the advisory is published once users have had a reasonable chance to upgrade.

## Scope

lastcopy runs `git` in the directory you point it at and reads file names and sizes there. It makes no network calls. A way to make `lastcopy rm` delete something it did not report, or to make a check run a program that the inspected repository controls, is in scope. Reports about `git` itself should go to the Git project.
