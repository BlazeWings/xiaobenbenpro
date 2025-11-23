// 配置
const CONFIG = {
    API_KEY: 'sk-QyGX8xsz9qqSTcVQeCQNIWEmha3rnf2cldKS1rteEMLDoYwI',
    API_URL: 'https://api.moonshot.cn/v1/chat/completions',
    GROUP_SIZE: 10,
    MAX_REVIEW_OPTIONS: 4,
    SPEECH_LANG: 'en-US'
};

// 数据管理
class DataManager {
    constructor() {
        this.storageKey = 'aiEnglishLearning';
        this.data = this.loadData();
    }
    
    loadData() {
        const saved = localStorage.getItem(this.storageKey);
        return saved ? JSON.parse(saved) : {
            words: [],
            learnedWords: new Set(),
            reviewQueue: [],
            dailyProgress: { date: new Date().toDateString(), count: 0, words: [] },
            settings: {
                notificationEnabled: true,
                reminderTime: '20:00',
                categories: ['daily', 'business', 'travel', 'academic']
            },
            learningHistory: []
        };
    }
    
    saveData() {
        localStorage.setItem(this.storageKey, JSON.stringify({
            ...this.data,
            learnedWords: Array.from(this.data.learnedWords)
        }));
    }
    
    // 添加单词
    addWord(word, phonetic, meaning, category = 'daily', difficulty = 'medium') {
        const newWord = {
            id: Date.now() + Math.random(),
            word,
            phonetic,
            meaning,
            category,
            difficulty,
            addedDate: new Date().toISOString(),
            srsLevel: 0,
            nextReview: new Date().toISOString(),
            reviewCount: 0,
            failureCount: 0,
            learned: false
        };
        this.data.words.push(newWord);
        this.saveData();
        return newWord;
    }
    
    // 批量导入
    importWords(csvData) {
        const lines = csvData.trim().split('\n');
        let imported = 0;
        lines.forEach(line => {
            const [word, phonetic, meaning, category, difficulty] = line.split(',');
            if (word && meaning) {
                this.addWord(word.trim(), (phonetic || '').trim(), meaning.trim(), 
                           (category || 'daily').trim(), (difficulty || 'medium').trim());
                imported++;
            }
        });
        this.saveData();
        return imported;
    }
    
    // 获取今日学习单词
    getTodaysWords() {
        const today = new Date().toDateString();
        if (this.data.dailyProgress.date !== today) {
            this.data.dailyProgress = { date: today, count: 0, words: [] };
        }
        
        // 基于学习进度智能推荐
        const availableWords = this.data.words.filter(w => 
            !this.data.learnedWords.has(w.id) && w.category !== 'mastered'
        );
        
        // 按难度和分类排序
        availableWords.sort((a, b) => {
            const diffOrder = { easy: 0, medium: 1, hard: 2 };
            return diffOrder[a.difficulty] - diffOrder[b.difficulty];
        });
        
        return availableWords.slice(0, CONFIG.GROUP_SIZE);
    }
    
    // 标记单词已学习
    markAsLearned(wordId) {
        this.data.learnedWords.add(wordId);
        const word = this.data.words.find(w => w.id === wordId);
        if (word) {
            word.learned = true;
            word.srsLevel = 1;
            const nextReview = new Date();
            nextReview.setDate(nextReview.getDate() + 1);
            word.nextReview = nextReview.toISOString();
            this.updateReviewQueue();
        }
        this.saveData();
    }
    
    // 更新复习队列
    updateReviewQueue() {
        const now = new Date().toISOString();
        this.data.reviewQueue = this.data.words
            .filter(w => w.nextReview <= now && w.learned)
            .sort((a, b) => new Date(a.nextReview) - new Date(b.nextReview));
    }
    
    // 更新SRS
    updateSRS(wordId, success) {
        const word = this.data.words.find(w => w.id === wordId);
        if (!word) return;
        
        if (success) {
            word.reviewCount++;
            word.failureCount = 0;
            word.srsLevel = Math.min(word.srsLevel + 1, 8);
            
            // 间隔重复算法
            const intervals = [1, 2, 4, 7, 15, 30, 60, 120];
            const days = intervals[word.srsLevel - 1] || 120;
            
            const nextReview = new Date();
            nextReview.setDate(nextReview.getDate() + days);
            word.nextReview = nextReview.toISOString();
            
            // 如果达到高级别，标记为已掌握
            if (word.srsLevel >= 5) {
                word.category = 'mastered';
            }
        } else {
            word.failureCount++;
            word.srsLevel = Math.max(1, word.srsLevel - 1);
            
            // 失败策略：增加复习频率
            const nextReview = new Date();
            const hours = Math.max(1, 6 - word.failureCount * 2);
            nextReview.setHours(nextReview.getHours() + hours);
            word.nextReview = nextReview.toISOString();
        }
        
        this.saveData();
    }
}

// AI服务
class AIService {
    constructor() {
        this.apiKey = CONFIG.API_KEY;
        this.apiUrl = CONFIG.API_URL;
    }
    
    async callAPI(messages, temperature = 0.7) {
        try {
            const response = await fetch(this.apiUrl, {
                method: 'POST',
                headers: {
                    'Content-Type': 'application/json',
                    'Authorization': `Bearer ${this.apiKey}`
                },
                body: JSON.stringify({
                    model: 'moonshot-v1-8k',
                    messages: messages,
                    temperature: temperature
                })
            });
            
            const data = await response.json();
            return data.choices[0].message.content;
        } catch (error) {
            console.error('API调用失败:', error);
            throw error;
        }
    }
    
    // 获取单词详细信息
    async getWordInfo(word) {
        const prompt = `请提供单词"${word}"的详细信息，格式如下：
1. 音标（美式发音）
2. 中文释义（简洁）
3. 词性
4. 一个实用例句`;
        
        const response = await this.callAPI([
            { role: 'system', content: '你是一个专业的英语词典助手' },
            { role: 'user', content: prompt }
        ], 0.3);
        
        return this.parseWordInfo(response);
    }
    
    parseWordInfo(info) {
        const lines = info.split('\n').filter(l => l.trim());
        return {
            phonetic: lines[0]?.replace('音标：', '') || '',
            meaning: lines[1]?.replace('释义：', '') || '',
            partOfSpeech: lines[2]?.replace('词性：', '') || '',
            example: lines[3]?.replace('例句：', '') || ''
        };
    }
    
    // 生成对话
    async generateConversation(words) {
        const wordList = words.map(w => w.word).join(', ');
        const prompt = `基于以下单词生成一段自然的英文对话（3-5轮），并使用这些单词：
${wordList}

要求：
1. 对话要有情境和人物
2. 单词要自然融入对话
3. 每句对话后标注中文翻译
4. 对话要生动有趣`;
        
        const response = await this.callAPI([
            { role: 'system', content: '你是一个英语对话生成助手' },
            { role: 'user', content: prompt }
        ], 0.8);
        
        return response;
    }
    
    // 生成小说
    async generateStory(words) {
        const wordList = words.map(w => `${w.word}(${w.meaning})`).join(',');
        const prompt = `用以下单词创作一段有趣的情景故事，风格类似都市言情小说，要求：
1. 必须包含所有提供的单词
2. 在英文单词后标注中文释义
3. 故事要有情节和人物对话
4. 语言生动，情节连贯
5. 篇幅300-400字

单词列表：${wordList}

参考风格："你还记得大学时的mathematics（数学）课吗？"秦天坐在loft（阁楼）里，看着对面穿着wool（羊毛）衫的苏眉，眼中闪过一丝怀念...`;
        
        const response = await this.callAPI([
            { role: 'system', content: '你是一个创意写作助手，擅长将英语单词融入中文故事' },
            { role: 'user', content: prompt }
        ], 0.9);
        
        return response;
    }
    
    // 生成复习测试
    async generateReviewQuiz(word) {
        const prompt = `为单词"${word.word}"生成一个复习测试题：
1. 提供3个错误的中文释义选项
2. 提供1个正确的释义选项
3. 选项要具有迷惑性
4. 返回JSON格式：{"correct": "正确释义", "options": ["选项1","选项2","选项3","选项4"]}`;
        
        const response = await this.callAPI([
            { role: 'system', content: '你是一个英语测试生成器，只返回JSON格式' },
            { role: 'user', content: prompt }
        ], 0.5);
        
        try {
            return JSON.parse(response);
        } catch (e) {
            console.error('解析测试题失败:', e);
            return this.generateDefaultQuiz(word);
        }
    }
    
    generateDefaultQuiz(word) {
        const wrongOptions = [
            '完全不同的意思',
            '相似但错误的解释',
            '与单词无关的释义',
            '另一个错误答案'
        ].slice(0, 3);
        
        return {
            correct: word.meaning,
            options: [word.meaning, ...wrongOptions].sort(() => Math.random() - 0.5)
        };
    }
}

// 语音服务
class SpeechService {
    constructor() {
        this.synth = window.speechSynthesis;
        this.voices = [];
        this.loadVoices();
    }
    
    loadVoices() {
        this.voices = this.synth.getVoices();
        if (this.voices.length === 0) {
            this.synth.addEventListener('voiceschanged', () => {
                this.voices = this.synth.getVoices();
            });
        }
    }
    
    speak(text, lang = CONFIG.SPEECH_LANG) {
        if (!this.synth) return;
        
        const utterance = new SpeechSynthesisUtterance(text);
        utterance.lang = lang;
        utterance.rate = 0.9;
        utterance.pitch = 1.0;
        
        const voice = this.voices.find(v => v.lang.includes(lang.split('-')[0]));
        if (voice) utterance.voice = voice;
        
        this.synth.speak(utterance);
    }
    
    stop() {
        if (this.synth) this.synth.cancel();
    }
}

// UI控制器
class UIController {
    constructor() {
        this.dataManager = new DataManager();
        this.aiService = new AIService();
        this.speechService = new SpeechService();
        this.currentGroup = [];
        this.currentWordIndex = 0;
        this.reviewingWord = null;
        
        this.init();
    }
    
    init() {
        this.bindEvents();
        this.updateUI();
        this.checkDailyReminder();
        this.initDefaultWords();
        
        // 检查是否有保存的学习进度
        if (this.dataManager.data.dailyProgress.words.length > 0) {
            this.loadLearningGroup();
        }
    }
    
    // 初始化默认单词
    initDefaultWords() {
        if (this.dataManager.data.words.length === 0) {
            const defaultWords = [
                { word: 'hello', phonetic: 'həˈləʊ', meaning: '你好', category: 'daily', difficulty: 'easy' },
                { word: 'world', phonetic: 'wɜːrld', meaning: '世界', category: 'daily', difficulty: 'easy' },
                { word: 'business', phonetic: 'ˈbɪznəs', meaning: '商业', category: 'business', difficulty: 'medium' },
                { word: 'travel', phonetic: 'ˈtrævl', meaning: '旅行', category: 'travel', difficulty: 'easy' },
                { word: 'mathematics', phonetic: 'ˌmæθəˈmætɪks', meaning: '数学', category: 'academic', difficulty: 'medium' },
                { word: 'loft', phonetic: 'lɔːft', meaning: '阁楼', category: 'daily', difficulty: 'easy' },
                { word: 'wool', phonetic: 'wʊl', meaning: '羊毛', category: 'daily', difficulty: 'easy' },
                { word: 'cheque', phonetic: 'tʃek', meaning: '支票', category: 'business', difficulty: 'medium' },
                { word: 'cool', phonetic: 'kuːl', meaning: '冷酷的', category: 'daily', difficulty: 'easy' },
                { word: 'pupil', phonetic: 'ˈpjuːpl', meaning: '学生', category: 'academic', difficulty: 'easy' }
            ];
            
            defaultWords.forEach(w => {
                this.dataManager.addWord(w.word, w.phonetic, w.meaning, w.category, w.difficulty);
            });
            
            this.showNotification('已加载默认单词本！');
        }
    }
    
    bindEvents() {
        // 导航切换
        document.querySelectorAll('.nav-tab').forEach(tab => {
            tab.addEventListener('click', (e) => {
                if (e.target.dataset.section) {
                    this.switchSection(e.target.dataset.section);
                }
            });
        });
        
        // 学习相关
        document.getElementById('next-group-btn')?.addEventListener('click', () => {
            this.loadNextGroup();
        });
        
        // 复习相关
        document.getElementById('start-review-btn')?.addEventListener('click', () => {
            this.startReview();
        });
        
        // AI对话
        document.getElementById('send-chat')?.addEventListener('click', () => {
            this.sendChatMessage();
        });
        
        document.getElementById('chat-input')?.addEventListener('keypress', (e) => {
            if (e.key === 'Enter') this.sendChatMessage();
        });
        
        // AI小说
        document.getElementById('generate-story-btn')?.addEventListener('click', () => {
            this.generateStory();
        });
        
        // 设置相关
        document.getElementById('import-btn')?.addEventListener('click', () => {
            this.importWords();
        });
        
        // 单词库筛选
        document.getElementById('category-filter')?.addEventListener('change', () => {
            this.updateWordBank();
        });
        
        document.getElementById('search-word')?.addEventListener('input', () => {
            this.updateWordBank();
        });
        
        // 复习提醒
        document.getElementById('notification-enabled')?.addEventListener('change', (e) => {
            this.dataManager.data.settings.notificationEnabled = e.target.checked;
            this.dataManager.saveData();
        });
        
        document.getElementById('reminder-time')?.addEventListener('change', (e) => {
            this.dataManager.data.settings.reminderTime = e.target.value;
            this.dataManager.saveData();
        });
    }
    
    switchSection(sectionId) {
        // 隐藏所有section
        document.querySelectorAll('.content-section').forEach(section => {
            section.classList.remove('active');
        });
        
        // 移除所有nav-tab的active类
        document.querySelectorAll('.nav-tab').forEach(tab => {
            tab.classList.remove('active');
        });
        
        // 显示目标section
        document.getElementById(sectionId).classList.add('active');
        document.querySelector(`[data-section="${sectionId}"]`).classList.add('active');
        
        // 根据section加载相应内容
        if (sectionId === 'wordbank') {
            this.updateWordBank();
        } else if (sectionId === 'review') {
            this.updateReviewCount();
        } else if (sectionId === 'settings') {
            this.updateStats();
        }
    }
    
    loadLearningGroup() {
        const words = this.dataManager.getTodaysWords();
        if (words.length === 0) {
            document.getElementById('word-card-container').innerHTML = `
                <div style="text-align: center; padding: 40px;">
                    <i class="fas fa-check-circle" style="font-size: 3em; color: #4CAF50;"></i>
                    <h3>今日学习任务已完成！</h3>
                    <p>明天再来学习新单词吧</p>
                </div>
            `;
            document.getElementById('next-group-btn').style.display = 'none';
            return;
        }
        
        this.currentGroup = words;
        this.currentWordIndex = 0;
        this.displayCurrentWord();
        this.updateProgress();
    }
    
    displayCurrentWord() {
        if (this.currentWordIndex >= this.currentGroup.length) {
            this.completeGroup();
            return;
        }
        
        const word = this.currentGroup[this.currentWordIndex];
        const container = document.getElementById('word-card-container');
        
        const difficultyClass = `difficulty-${word.difficulty}`;
        const difficultyText = {
            easy: '简单',
            medium: '中等',
            hard: '困难'
        }[word.difficulty];
        
        container.innerHTML = `
            <div class="word-card">
                <span class="difficulty-badge ${difficultyClass}">${difficultyText}</span>
                <h2 onclick="uiController.speakWord('${word.word}')">
                    ${word.word}
                    <i class="fas fa-volume-up" style="font-size: 0.5em; margin-left: 10px;"></i>
                </h2>
                <div class="pronunciation">${word.phonetic || ''}</div>
                <p>${word.meaning}</p>
                <div style="margin-top: 20px;">
                    <button class="nav-tab" onclick="uiController.markWordAsLearned(${word.id})">
                        <i class="fas fa-check"></i> 我已学会
                    </button>
                    <button class="nav-tab" onclick="uiController.nextWord()">
                        <i class="fas fa-arrow-right"></i> 下一个
                    </button>
                </div>
            </div>
        `;
    }
    
    speakWord(word) {
        this.speechService.speak(word);
        this.showNotification(`正在朗读: ${word}`);
    }
    
    nextWord() {
        this.currentWordIndex++;
        this.displayCurrentWord();
        this.updateProgress();
    }
    
    markWordAsLearned(wordId) {
        this.dataManager.markAsLearned(wordId);
        this.showNotification('单词已加入单词库！');
        this.nextWord();
    }
    
    updateProgress() {
        const progress = (this.dataManager.data.dailyProgress.count / 10) * 100;
        document.getElementById('daily-progress').style.width = `${progress}%`;
        document.getElementById('progress-text').textContent = 
            `${this.dataManager.data.dailyProgress.count}/10`;
    }
    
    completeGroup() {
        document.getElementById('word-card-container').innerHTML = `
            <div style="text-align: center; padding: 40px;">
                <i class="fas fa-trophy" style="font-size: 3em; color: #FFD700;"></i>
                <h3>本组学习完成！</h3>
                <p>恭喜你完成了10个单词的学习</p>
            </div>
        `;
        document.getElementById('next-group-btn').style.display = 'block';
    }
    
    loadNextGroup() {
        // 更新今日进度
        this.dataManager.data.dailyProgress.count += this.currentGroup.length;
        this.dataManager.data.dailyProgress.words.push(...this.currentGroup.map(w => w.id));
        this.dataManager.saveData();
        
        // 加载下一组
        this.loadLearningGroup();
        document.getElementById('next-group-btn').style.display = 'none';
    }
    
    // 智能复习
    updateReviewCount() {
        this.dataManager.updateReviewQueue();
        const count = this.dataManager.data.reviewQueue.length;
        document.getElementById('review-count').textContent = count;
        document.getElementById('start-review-btn').style.display = count > 0 ? 'block' : 'none';
    }
    
    async startReview() {
        this.dataManager.updateReviewQueue();
        if (this.dataManager.data.reviewQueue.length === 0) {
            this.showNotification('没有需要复习的单词！');
            return;
        }
        
        document.getElementById('start-review-btn').style.display = 'none';
        document.getElementById('review-quiz').style.display = 'block';
        
        await this.showNextReviewWord();
    }
    
    async showNextReviewWord() {
        if (this.dataManager.data.reviewQueue.length === 0) {
            document.getElementById('review-quiz').innerHTML = `
                <div style="text-align: center; padding: 40px;">
                    <i class="fas fa-check-circle" style="font-size: 3em; color: #4CAF50;"></i>
                    <h3>复习完成！</h3>
                    <button class="nav-tab" onclick="location.reload()">
                        <i class="fas fa-redo"></i> 再来一轮
                    </button>
                </div>
            `;
            return;
        }
        
        this.reviewingWord = this.dataManager.data.reviewQueue[0];
        const quiz = await this.aiService.generateReviewQuiz(this.reviewingWord);
        
        const container = document.getElementById('review-quiz');
        container.innerHTML = `
            <div class="word-card">
                <h2 onclick="uiController.speakWord('${this.reviewingWord.word}')">
                    ${this.reviewingWord.word}
                    <i class="fas fa-volume-up" style="font-size: 0.5em; margin-left: 10px;"></i>
                </h2>
                <p>请选择正确的释义：</p>
                <div style="margin-top: 20px;">
                    ${quiz.options.map((option, index) => `
                        <button class="quiz-option" onclick="uiController.submitReviewAnswer(${index === quiz.options.indexOf(quiz.correct)})">
                            ${option}
                        </button>
                    `).join('')}
                </div>
            </div>
        `;
    }
    
    submitReviewAnswer(isCorrect) {
        const options = document.querySelectorAll('.quiz-option');
        options.forEach((option, index) => {
            if (option.textContent === this.reviewingWord.meaning) {
                option.classList.add('correct');
            } else if (!isCorrect && option === document.activeElement) {
                option.classList.add('incorrect');
            }
        });
        
        // 更新SRS
        this.dataManager.updateSRS(this.reviewingWord.id, isCorrect);
        
        if (isCorrect) {
            this.showNotification('回答正确！');
            this.dataManager.data.reviewQueue.shift();
            setTimeout(() => this.showNextReviewWord(), 1500);
        } else {
            this.showNotification(`回答错误！正确答案是：${this.reviewingWord.meaning}`, 'error');
            // 失败策略：显示例句帮助记忆
            setTimeout(() => {
                this.showFailureHelp();
            }, 2000);
        }
    }
    
    showFailureHelp() {
        const container = document.getElementById('review-quiz');
        container.innerHTML += `
            <div style="margin-top: 20px; padding: 15px; background: #fff3cd; border-radius: 10px;">
                <p><i class="fas fa-lightbulb"></i> 记忆提示：再仔细看看这个单词的用法</p>
                <button class="nav-tab" onclick="uiController.showNextReviewWord()">
                    <i class="fas fa-arrow-right"></i> 继续
                </button>
            </div>
        `;
    }
    
    // AI对话
    async sendChatMessage() {
        const input = document.getElementById('chat-input');
        const message = input.value.trim();
        if (!message) return;
        
        this.addChatMessage(message, 'user');
        input.value = '';
        
        // 使用已学单词生成上下文
        const learnedWords = this.dataManager.data.words
            .filter(w => this.dataManager.data.learnedWords.has(w.id))
            .slice(-5);
        
        const context = learnedWords.length > 0 ? 
            `使用这些已学单词进行对话：${learnedWords.map(w => w.word).join(', ')}` : '';
        
        try {
            const response = await this.aiService.callAPI([
                { role: 'system', content: `你是一个英语对话伙伴。${context}。用自然英语回复，必要时提供中文解释。` },
                { role: 'user', content: message }
            ], 0.8);
            
            this.addChatMessage(response, 'ai');
        } catch (error) {
            this.addChatMessage('抱歉，AI服务暂时不可用，请稍后再试。', 'ai');
        }
    }
    
    addChatMessage(message, sender) {
        const container = document.getElementById('chat-messages');
        const messageDiv = document.createElement('div');
        messageDiv.className = `message ${sender}`;
        messageDiv.textContent = message;
        container.appendChild(messageDiv);
        container.scrollTop = container.scrollHeight;
    }
    
    // AI小说生成
    async generateStory() {
        const learnedToday = this.dataManager.data.dailyProgress.words.slice(-10)
            .map(id => this.dataManager.data.words.find(w => w.id === id))
            .filter(w => w);
        
        if (learnedToday.length === 0) {
            this.showNotification('请先学习一些单词！');
            return;
        }
        
        const container = document.getElementById('story-container');
        container.style.display = 'block';
        container.innerHTML = '<p><i class="fas fa-spinner fa-spin"></i> 正在生成故事...</p>';
        
        try {
            const story = await this.aiService.generateStory(learnedToday);
            this.displayStory(story, learnedToday);
        } catch (error) {
            container.innerHTML = '<p style="color: red;">生成失败，请重试</p>';
        }
    }
    
    displayStory(story, words) {
        const container = document.getElementById('story-container');
        let processedStory = story;
        
        // 高亮单词
        words.forEach(word => {
            const regex = new RegExp(`(${word.word})`, 'gi');
            processedStory = processedStory.replace(regex, 
                `<span class="highlight-word" data-meaning="${word.meaning}" 
                      onclick="uiController.speakWord('${word.word}')">$1</span>`
            );
        });
        
        container.innerHTML = `
            <h3 style="margin-bottom: 20px;"><i class="fas fa-book"></i> 今日故事</h3>
            <div style="margin-bottom: 20px;">${processedStory}</div>
            <button class="nav-tab" onclick="uiController.speakStory()">
                <i class="fas fa-volume-up"></i> 朗读全文
            </button>
        `;
    }
    
    speakStory() {
        const storyText = document.getElementById('story-container').textContent;
        this.speechService.speak(storyText, 'zh-CN');
    }
    
    // 单词库管理
    updateWordBank() {
        const category = document.getElementById('category-filter').value;
        const search = document.getElementById('search-word').value.toLowerCase();
        
        let words = this.dataManager.data.words;
        
        if (category) {
            words = words.filter(w => w.category === category);
        }
        
        if (search) {
            words = words.filter(w => 
                w.word.toLowerCase().includes(search) || 
                w.meaning.toLowerCase().includes(search)
            );
        }
        
        const container = document.getElementById('word-bank-list');
        container.innerHTML = words.map(word => `
            <div class="word-item">
                <h3>${word.word} 
                    <i class="fas fa-volume-up" style="cursor: pointer;" 
                       onclick="uiController.speakWord('${word.word}')"></i>
                </h3>
                <p>${word.meaning}</p>
                <p style="font-size: 14px; color: #666;">${word.phonetic || ''}</p>
                <div class="srs-info">
                    <i class="fas fa-calendar"></i> 下次复习: ${new Date(word.nextReview).toLocaleDateString()}<br>
                    <i class="fas fa-chart-line"></i> 掌握等级: ${word.srsLevel}<br>
                    <i class="fas fa-tag"></i> 分类: ${this.getCategoryName(word.category)}
                </div>
            </div>
        `).join('');
    }
    
    getCategoryName(category) {
        const names = {
            daily: '日常',
            business: '商务',
            travel: '旅游',
            academic: '学术',
            mastered: '已掌握'
        };
        return names[category] || category;
    }
    
    // 单词导入
    importWords() {
        const importData = document.getElementById('import-data').value.trim();
        if (!importData) {
            this.showNotification('请输入要导入的单词！', 'error');
            return;
        }
        
        try {
            const count = this.dataManager.importWords(importData);
            this.showNotification(`成功导入 ${count} 个单词！`);
            document.getElementById('import-data').value = '';
            this.updateWordBank();
        } catch (error) {
            this.showNotification('导入失败，请检查格式！', 'error');
        }
    }
    
    // 学习统计
    updateStats() {
        const learned = this.dataManager.data.words.filter(w => w.learned).length;
        const mastered = this.dataManager.data.words.filter(w => w.category === 'mastered').length;
        const today = this.dataManager.data.dailyProgress.count;
        
        document.getElementById('stats-learned').textContent = learned;
        document.getElementById('stats-mastered').textContent = mastered;
        document.getElementById('stats-today').textContent = today;
    }
    
    // 通知系统
    showNotification(message, type = 'success') {
        const notification = document.getElementById('notification');
        notification.textContent = message;
        notification.style.background = type === 'error' ? '#F44336' : '#4CAF50';
        notification.classList.add('show');
        
        setTimeout(() => {
            notification.classList.remove('show');
        }, 3000);
    }
    
    // 每日提醒
    checkDailyReminder() {
        if (!this.dataManager.data.settings.notificationEnabled) return;
        
        const now = new Date();
        const reminderTime = this.dataManager.data.settings.reminderTime;
        const [hours, minutes] = reminderTime.split(':').map(Number);
        
        if (now.getHours() === hours && now.getMinutes() === minutes) {
            this.showNotification('该学习英语啦！今天有新知识等着你哦~');
        }
    }
}

// 全局实例
const uiController = new UIController();

// 每分钟检查一次提醒
setInterval(() => {
    uiController.checkDailyReminder();
}, 60000);

// 页面加载完成后自动加载第一组单词
window.addEventListener('load', () => {
    setTimeout(() => {
        if (uiController.currentGroup.length === 0) {
            uiController.loadLearningGroup();
        }
    }, 1000);
});