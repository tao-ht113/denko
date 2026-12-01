        // 検索対象のデータを定義
        const siteContent = [
            {
                title: "ホーム",
                url: "index.html",
                content: "↑クリック",
                keywords: ["苫小牧", "サイト", "苫小牧の魅力", "発信", "魅力", "苫小牧の魅力を発信しています"]
            },
            {
                title: "グルメ",
                url: "gourmet.html",
                content: "↑クリック",
                keywords: ["三ツ星", "よいとまけ", "日本一食べづらいお菓子", "苫小牧のグルメ","グルメ","日本一","お菓子","yoitomake","gourmet"]
            },
            {
                title: "イベント",
                url: "festival.html",
                content: "↑クリック",
                keywords: ["TOMAKOMAI　MIRAIFEST","苫小牧港まつり","樽前山神社祭り","TOMAKOMAIMIRAIFEST","TOMAKOMAI","MIRAIFEST","苫小牧ミライフェスト","festival","event","イベント"]
            }, 
            {
                title: "関連リンク",
                url: "link.html",
                content: "↑クリック",
                keywords: ["苫小牧", "リンク", "関連リンク","MIRAIFEST","TOMAKOMAI","苫小牧市","苫小牧ミライフェスト","link"]
            },
            {
                title: "ご質問",
                url: "form.html",
                content: "↑クリック",
                keywords: ["ご質問","お問い合わせ","お問い合わせフォーム","お問い合わせフォーム","質問","form"]
            },
            {
                title: "お問い合わせ",
                url: "inquiry.html",
                content: "↑クリック",
                keywords: ["お問い合わせ","Instagram","Mail","メール","inquiry","mail"]
            },
            // 必要に応じて他のページも追加してください
        ];
        
        function searchSite() {
            const searchTerm = document.getElementById('search-input').value.toLowerCase();
            if (!searchTerm) {
                alert('検索キーワードを入力してください。');
                return;
            }
        
            const resultsDiv = document.getElementById('search-results');
            resultsDiv.innerHTML = ''; // 以前の検索結果をクリア
        
            const results = siteContent.filter(page => {
                return page.title.toLowerCase().includes(searchTerm) ||
                       page.content.toLowerCase().includes(searchTerm) ||
                       page.keywords.some(keyword => keyword.toLowerCase().includes(searchTerm));
            });
        
            if (results.length > 0) {
                results.forEach(result => {
                    const resultItem = document.createElement('div');
                    resultItem.className = 'search-result-item';
                    resultItem.innerHTML = `
                        <h3><a href="${result.url}">${result.title}</a></h3>
                        <p>${highlightText(result.content, searchTerm)}</p>
                        <div class="keywords">
                            ${result.keywords.map(keyword => `<span class="keyword-tag">${keyword}</span>`).join('')}
                        </div>
                    `;
                    resultsDiv.appendChild(resultItem);
                });
            } else {
                resultsDiv.innerHTML = '<p class="no-results">検索結果が見つかりませんでした。</p>';
            }
        }
        
        function highlightText(text, searchTerm) {
            const regex = new RegExp(`(${searchTerm})`, 'gi');
            return text.replace(regex, '<span class="highlight">$1</span>');
        }
        
        // Enterキーでも検索できるようにする
        document.getElementById('search-input').addEventListener('keypress', function(e) {
            if (e.key === 'Enter') {
                searchSite();
            }
        });