| Runtime | Scenario | Frame p50/p95/p99/max ms | >16.7/>33/>50 | Key-to-paint p50/p95/max ms | IPC | React commits |
|---|---|---|---|---|---|---|
| chrome-headed (mock) | S1 typing (10 tasks) | 13.3/13.4/13.5/13.6 | 0/0/0 | type 6.8/13/13.6; tab-accept 13.3/13.4/13.4 | 2 (0.01/char) | 58 (0.29/char) |
| chrome-headed (mock) | S1 typing (200 tasks) | 13.3/13.4/13.5/13.5 | 0/0/0 | type 7/13.1/13.7; tab-accept 13.4/13.6/13.6 | 1 (0.005/char) | 78 (0.39/char) |
| chrome-headed (mock) | S1 typing (1000 tasks) | 13.3/13.4/13.5/13.5 | 0/0/0 | type 6.9/13.1/13.7; tab-accept 13.5/13.5/13.5 | 1 (0.005/char) | 82 (0.41/char) |
| chrome-headed (mock) | S2 checkbox toggle (200 tasks) | 13.3/13.4/13.5/13.6 | 0/0/0 | checkbox 7.8/12.4/12.4 | 20 | 62 |
| chrome-headed (mock) | S3 priority change (200 tasks) | 13.3/13.4/13.5/13.5 | 0/0/0 | priority 10.5/11.7/11.7 | 8 | 30 |
| chrome-headed (mock) | S4 profile switch + All view | 13.3/13.4/13.5/13.5 | 0/0/0 | profile-switch 7/13.2/13.2; all-view-open 9.8/9.8/9.8; filter-change 12.5/15.1/15.1 | 32 | 166 |
| chrome-headed (mock) | S5 Ctrl+K search (10k corpus) | 13.3/13.4/13.5/13.5 | 0/0/0 | ctrl-k-open 5.3/6/6; search-results 173.6/176.8/176.8; overlay-close 2.2/3.3/3.3 | 3 | 195 |
| chrome-headed (mock) | S6 settings open/change/close | 13.3/13.4/13.5/13.5 | 0/0/0 | settings-open 6.5/7.8/7.8; settings-change 8.6/10.4/10.5; settings-close 10.1/10.2/10.2 | 20 | 70 |
| chrome-headed (mock) | S7 hide (slide out) | 13.3/13.4/13.5/13.5 | 0/0/0 | – | 1 | 2 |
| chrome-headed (mock) | S7 show (slide in) | 13.3/13.4/13.5/13.5 | 0/0/0 | – | 1 | 2 |
| chrome-headed (mock) | S8 resize (container width) | 13.3/13.4/13.5/13.5 | 0/0/0 | – | 0 | 178 |
| chrome-headed (mock) | S9 scroll (1000 tasks) | 13.3/13.4/13.5/13.5 | 0/0/0 | – | 0 | 612 |
| tauri-dev | S1 typing (10 tasks) | 16/17/17/19 | 39/0/0 | type 8/17/17; tab-accept 17/17/17 | 2 (0.01/char) | 10 (0.05/char) |
| tauri-dev | S1 typing (200 tasks) | 16/17/17/17 | 40/0/0 | type 7/17/18; tab-accept 17/17/17 | 1 (0.005/char) | 16 (0.08/char) |
| tauri-dev | S1 typing (1000 tasks) | 16/17/17/17 | 44/0/0 | type 12/17/19; tab-accept 17/17/17 | 1 (0.005/char) | 16 (0.08/char) |
| tauri-dev | S2 checkbox toggle (200 tasks) | 16/17/18/21 | 27/0/0 | checkbox 15/23/23 | 20 | 74 |
| tauri-dev | S3 priority change (200 tasks) | 16/17/17/17 | 7/0/0 | priority 13/14/14 | 8 | 20 |
| tauri-dev | S4 profile switch + All view | 16/17/17/28 | 26/0/0 | profile-switch 7/8/8; all-view-open 14/14/14; filter-change 17/18/18 | 32 | 154 |
| tauri-dev | S5 Ctrl+K search (10k corpus) | 16/17/17/17 | 22/0/0 | ctrl-k-open 7/52/52; search-results 185/187/187; overlay-close 9/9/9 | 3 | 195 |
| tauri-dev | S6 settings open/change/close | 16/17/17/17 | 37/0/0 | settings-open 6/105/105; settings-change 5/8/17; settings-close 3/4/4 | 20 | 70 |
| tauri-dev | S7 hide (slide out) | 16/17/17/17 | 1/0/0 | – | 1 | 2 |
| tauri-dev | S7 show (slide in) | 16/17/20/20 | 3/0/0 | – | 2 | 2 |
| tauri-dev | S8 resize (GTK set_size per frame) | 13/18/18/21 | 34/0/0 | – | 256 | 150 |
| tauri-dev | S9 scroll (1000 tasks) | 16/17/17/18 | 18/0/0 | – | 0 | 478 |
| tauri-release | S1 typing (10 tasks) | 16/17/17/17 | 34/0/0 | type 10/16/17; tab-accept 16/17/17 | 2 (0.01/char) | 0 (0/char) |
| tauri-release | S1 typing (200 tasks) | 16/17/17/17 | 37/0/0 | type 11/17/18; tab-accept 17/17/17 | 1 (0.005/char) | 0 (0/char) |
| tauri-release | S1 typing (1000 tasks) | 16/17/17/17 | 35/0/0 | type 11/17/18; tab-accept 17/18/18 | 1 (0.005/char) | 0 (0/char) |
| tauri-release | S2 checkbox toggle (200 tasks) | 16/17/17/17 | 20/0/0 | checkbox 15/17/17 | 20 | 0 |
| tauri-release | S3 priority change (200 tasks) | 16/17/17/17 | 7/0/0 | priority 13/14/14 | 8 | 0 |
| tauri-release | S4 profile switch + All view | 16/17/17/18 | 27/0/0 | profile-switch 6/10/10; all-view-open 6/6/6; filter-change 16/17/17 | 32 | 0 |
| tauri-release | S5 Ctrl+K search (10k corpus) | 16/17/17/17 | 20/0/0 | ctrl-k-open 8/51/51; search-results 173/186/186; overlay-close 9/10/10 | 3 | 0 |
| tauri-release | S6 settings open/change/close | 16/17/17/17 | 37/0/0 | settings-open 5/91/91; settings-change 5/8/8; settings-close 3/6/6 | 20 | 0 |
| tauri-release | S7 hide (slide out) | 16/21/21/21 | 3/0/0 | – | 1 | 0 |
| tauri-release | S7 show (slide in) | 16/17/17/17 | 5/0/0 | – | 1 | 0 |
| tauri-release | S8 resize (GTK set_size per frame) | 13/16/18/18 | 14/0/0 | – | 256 | 0 |
| tauri-release | S9 scroll (1000 tasks) | 16/17/17/19 | 17/0/0 | – | 0 | 0 |
