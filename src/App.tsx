import { FormEvent, useEffect, useMemo, useState } from "react";
import {
  approveUser,
  createPost,
  deletePost,
  fetchAdminPosts,
  fetchAdminUsers,
  fetchPostsPage,
  fetchSession,
  getErrorMessage,
  loginAdmin,
  loginFriend,
  logoutSession,
  registerFriend,
  removeUser,
  revokeUser,
  updatePost,
  uploadImages
} from "./api";
import type { ManagedUsers, Post, PostDraft, Session } from "./types";

const HISTORY_BATCH = 5;

const EMPTY_DRAFT: PostDraft = {
  locationName: "",
  lat: "",
  lng: "",
  text: "",
  imageLinks: "",
  uploadedImages: []
};

function formatDate(isoString: string): string {
  return new Intl.DateTimeFormat(undefined, {
    dateStyle: "medium",
    timeStyle: "short"
  }).format(new Date(isoString));
}

function readImageLinks(raw: string): string[] {
  return raw
    .split(/\n|,/)
    .map((entry) => entry.trim())
    .filter(Boolean);
}

function unique(values: string[]): string[] {
  return Array.from(new Set(values));
}

function MiniMap({ lat, lng, locationName }: { lat: number; lng: number; locationName: string }) {
  const deltaLat = 0.04;
  const deltaLng = 0.06;
  const bbox = [lng - deltaLng, lat - deltaLat, lng + deltaLng, lat + deltaLat]
    .map((value) => value.toFixed(5))
    .join("%2C");
  const marker = `${lat.toFixed(5)}%2C${lng.toFixed(5)}`;
  const src = `https://www.openstreetmap.org/export/embed.html?bbox=${bbox}&layer=mapnik&marker=${marker}`;
  const mapLink = `https://www.openstreetmap.org/?mlat=${lat}&mlon=${lng}#map=10/${lat}/${lng}`;

  return (
    <div className="map-wrap">
      <iframe
        title={`Map preview for ${locationName}`}
        src={src}
        className="minimap"
        loading="lazy"
        referrerPolicy="no-referrer-when-downgrade"
      />
      <a href={mapLink} target="_blank" rel="noreferrer" className="map-link">
        Open full map
      </a>
    </div>
  );
}

function PostCard({ post, newest }: { post: Post; newest: boolean }) {
  return (
    <article className={`post-card ${newest ? "post-card-newest" : ""}`}>
      <div className="post-head">
        <h3>{post.locationName}</h3>
        <p>{formatDate(post.createdAt)}</p>
      </div>
      <p className="post-body">{post.text}</p>
      <MiniMap lat={post.lat} lng={post.lng} locationName={post.locationName} />
      {post.images.length > 0 && (
        <div className="image-grid">
          {post.images.map((image, index) => (
            <img key={`${post.id}-${index}`} src={image} alt={`${post.locationName} ${index + 1}`} />
          ))}
        </div>
      )}
    </article>
  );
}

function App() {
  const [session, setSession] = useState<Session>({ kind: "anonymous" });
  const [notice, setNotice] = useState<string>("");
  const [isBootstrapping, setIsBootstrapping] = useState(true);

  const [posts, setPosts] = useState<Post[]>([]);
  const [nextCursor, setNextCursor] = useState<string | null>(null);
  const [isFeedLoading, setIsFeedLoading] = useState(false);
  const [isLoadingMore, setIsLoadingMore] = useState(false);

  const [adminTab, setAdminTab] = useState<"posts" | "users">("posts");
  const [adminPosts, setAdminPosts] = useState<Post[]>([]);
  const [adminUsers, setAdminUsers] = useState<ManagedUsers>({ pending: [], approved: [] });
  const [isAdminLoading, setIsAdminLoading] = useState(false);
  const [editingPostId, setEditingPostId] = useState<string | null>(null);
  const [isSavingPost, setIsSavingPost] = useState(false);
  const [isUploadingImage, setIsUploadingImage] = useState(false);

  const [adminUsername, setAdminUsername] = useState("");
  const [adminPassword, setAdminPassword] = useState("");
  const [friendNickname, setFriendNickname] = useState("");
  const [friendPassword, setFriendPassword] = useState("");
  const [registerNickname, setRegisterNickname] = useState("");
  const [registerPassword, setRegisterPassword] = useState("");
  const [registerInfoMessage, setRegisterInfoMessage] = useState("");
  const [postDraft, setPostDraft] = useState<PostDraft>(EMPTY_DRAFT);

  const newestPost = posts[0] ?? null;
  const historyPosts = posts.slice(1);
  const pendingUsers = adminUsers.pending;
  const approvedUsers = adminUsers.approved;
  const allDraftImages = useMemo(
    () => unique([...readImageLinks(postDraft.imageLinks), ...postDraft.uploadedImages]),
    [postDraft.imageLinks, postDraft.uploadedImages]
  );

  async function loadFeedInitial(): Promise<void> {
    setIsFeedLoading(true);
    try {
      const page = await fetchPostsPage(null, HISTORY_BATCH);
      setPosts(page.posts);
      setNextCursor(page.nextCursor);
    } finally {
      setIsFeedLoading(false);
    }
  }

  async function loadAdminData(): Promise<void> {
    setIsAdminLoading(true);
    try {
      const [loadedPosts, loadedUsers] = await Promise.all([fetchAdminPosts(), fetchAdminUsers()]);
      setAdminPosts(loadedPosts);
      setAdminUsers(loadedUsers);
    } finally {
      setIsAdminLoading(false);
    }
  }

  useEffect(() => {
    let active = true;
    async function bootstrap(): Promise<void> {
      try {
        const [serverSession, postPage] = await Promise.all([fetchSession(), fetchPostsPage(null, HISTORY_BATCH)]);
        if (!active) {
          return;
        }
        setSession(serverSession);
        setPosts(postPage.posts);
        setNextCursor(postPage.nextCursor);
        if (serverSession.kind === "admin") {
          await loadAdminData();
        }
      } catch (error) {
        if (active) {
          setNotice(getErrorMessage(error));
        }
      } finally {
        if (active) {
          setIsBootstrapping(false);
        }
      }
    }
    void bootstrap();
    return () => {
      active = false;
    };
  }, []);

  function resetPostForm(): void {
    setEditingPostId(null);
    setPostDraft(EMPTY_DRAFT);
  }

  function startEditPost(post: Post): void {
    setEditingPostId(post.id);
    setPostDraft({
      locationName: post.locationName,
      lat: String(post.lat),
      lng: String(post.lng),
      text: post.text,
      imageLinks: post.images.join("\n"),
      uploadedImages: []
    });
    setAdminTab("posts");
  }

  async function logout(): Promise<void> {
    try {
      await logoutSession();
      setSession({ kind: "anonymous" });
      setAdminTab("posts");
      setNotice("Logged out.");
    } catch (error) {
      setNotice(getErrorMessage(error));
    }
  }

  async function handleAdminLogin(event: FormEvent<HTMLFormElement>): Promise<void> {
    event.preventDefault();
    try {
      const newSession = await loginAdmin(adminUsername, adminPassword);
      setSession(newSession);
      setAdminUsername("");
      setAdminPassword("");
      await loadAdminData();
      await loadFeedInitial();
      setNotice("Admin login successful.");
    } catch (error) {
      setNotice(getErrorMessage(error));
    }
  }

  async function handleFriendLogin(event: FormEvent<HTMLFormElement>): Promise<void> {
    event.preventDefault();
    try {
      const newSession = await loginFriend(friendNickname, friendPassword);
      setSession(newSession);
      setFriendNickname("");
      setFriendPassword("");
      setNotice("Login successful.");
    } catch (error) {
      setNotice(getErrorMessage(error));
    }
  }

  async function handleFriendRegistration(event: FormEvent<HTMLFormElement>): Promise<void> {
    event.preventDefault();
    try {
      await registerFriend(registerNickname, registerPassword, registerInfoMessage);
      setRegisterNickname("");
      setRegisterPassword("");
      setRegisterInfoMessage("");
      setNotice("Registration submitted. Login is enabled after admin approval.");
    } catch (error) {
      setNotice(getErrorMessage(error));
    }
  }

  async function handleImageUpload(event: FormEvent<HTMLInputElement>): Promise<void> {
    const target = event.currentTarget;
    if (!target.files || target.files.length === 0) {
      return;
    }
    setIsUploadingImage(true);
    try {
      const uploadedUrls = await uploadImages(target.files);
      setPostDraft((current) => ({
        ...current,
        uploadedImages: unique([...current.uploadedImages, ...uploadedUrls])
      }));
      setNotice("Image uploaded.");
    } catch (error) {
      setNotice(getErrorMessage(error));
    } finally {
      target.value = "";
      setIsUploadingImage(false);
    }
  }

  function removeDraftImage(url: string): void {
    setPostDraft((current) => {
      if (current.uploadedImages.includes(url)) {
        return {
          ...current,
          uploadedImages: current.uploadedImages.filter((image) => image !== url)
        };
      }
      const remainingLinks = readImageLinks(current.imageLinks).filter((link) => link !== url);
      return {
        ...current,
        imageLinks: remainingLinks.join("\n")
      };
    });
  }

  async function handlePostSubmit(event: FormEvent<HTMLFormElement>): Promise<void> {
    event.preventDefault();

    const lat = Number(postDraft.lat);
    const lng = Number(postDraft.lng);
    if (!Number.isFinite(lat) || !Number.isFinite(lng)) {
      setNotice("Latitude and longitude must be valid numbers.");
      return;
    }

    setIsSavingPost(true);
    try {
      const payload = {
        locationName: postDraft.locationName.trim(),
        lat,
        lng,
        text: postDraft.text.trim(),
        images: allDraftImages
      };
      if (editingPostId) {
        await updatePost(editingPostId, payload);
        setNotice("Post updated.");
      } else {
        await createPost(payload);
        setNotice("Post created.");
      }
      resetPostForm();
      await Promise.all([loadFeedInitial(), loadAdminData()]);
    } catch (error) {
      setNotice(getErrorMessage(error));
    } finally {
      setIsSavingPost(false);
    }
  }

  async function handleDeletePost(postId: string, locationName: string): Promise<void> {
    const confirmed = window.confirm(`Delete post for ${locationName}?`);
    if (!confirmed) {
      return;
    }
    try {
      await deletePost(postId);
      if (editingPostId === postId) {
        resetPostForm();
      }
      await Promise.all([loadFeedInitial(), loadAdminData()]);
      setNotice("Post deleted.");
    } catch (error) {
      setNotice(getErrorMessage(error));
    }
  }

  async function handleApproveUser(userId: string): Promise<void> {
    try {
      await approveUser(userId);
      await loadAdminData();
      setNotice("User approved.");
    } catch (error) {
      setNotice(getErrorMessage(error));
    }
  }

  async function handleRevokeUser(userId: string): Promise<void> {
    try {
      await revokeUser(userId);
      await loadAdminData();
      setNotice("User moved back to pending.");
    } catch (error) {
      setNotice(getErrorMessage(error));
    }
  }

  async function handleRemoveUser(userId: string, nickname: string): Promise<void> {
    const confirmed = window.confirm(`Remove user "${nickname}"?`);
    if (!confirmed) {
      return;
    }
    try {
      await removeUser(userId);
      await loadAdminData();
      setNotice("User removed.");
    } catch (error) {
      setNotice(getErrorMessage(error));
    }
  }

  async function handleLoadMore(): Promise<void> {
    if (!nextCursor || isLoadingMore) {
      return;
    }
    setIsLoadingMore(true);
    try {
      const page = await fetchPostsPage(nextCursor, HISTORY_BATCH);
      setPosts((current) => [...current, ...page.posts]);
      setNextCursor(page.nextCursor);
    } catch (error) {
      setNotice(getErrorMessage(error));
    } finally {
      setIsLoadingMore(false);
    }
  }

  if (isBootstrapping) {
    return (
      <div className="page">
        <header className="topbar">
          <div>
            <p className="eyebrow">ON TOUR</p>
            <h1>Personal Travel Log</h1>
          </div>
        </header>
        <main className="panel auth-panel">
          <p className="muted">Loading from API...</p>
        </main>
      </div>
    );
  }

  return (
    <div className="page">
      <div className="background-orb orb-a" />
      <div className="background-orb orb-b" />
      <header className="topbar">
        <div>
          <p className="eyebrow">ON TOUR</p>
          <h1>Personal Travel Log</h1>
        </div>
        <div className="session-actions">
          {session.kind === "friend" && <p>Signed in as {session.nickname}</p>}
          {session.kind === "admin" && (
            <p>
              Admin mode {pendingUsers.length > 0 ? `(${pendingUsers.length} pending approvals)` : ""}
            </p>
          )}
          {session.kind !== "anonymous" && (
            <button type="button" className="ghost-btn" onClick={() => void logout()}>
              Logout
            </button>
          )}
        </div>
      </header>

      {notice && <p className="notice">{notice}</p>}

      {session.kind === "anonymous" ? (
        <main className="auth-layout">
          <section className="panel auth-panel">
            <h2>Friends Login</h2>
            <form onSubmit={handleFriendLogin} className="form-grid">
              <label>
                Nickname
                <input
                  value={friendNickname}
                  onChange={(event) => setFriendNickname(event.target.value)}
                  placeholder="e.g. eli_berlin"
                  required
                />
              </label>
              <label>
                Password
                <input
                  type="password"
                  value={friendPassword}
                  onChange={(event) => setFriendPassword(event.target.value)}
                  required
                />
              </label>
              <button type="submit" className="solid-btn">
                Login
              </button>
            </form>
          </section>

          <section className="panel auth-panel">
            <h2>Friend Registration</h2>
            <form onSubmit={handleFriendRegistration} className="form-grid">
              <label>
                Nickname
                <input
                  value={registerNickname}
                  onChange={(event) => setRegisterNickname(event.target.value)}
                  required
                />
              </label>
              <label>
                Password
                <input
                  type="password"
                  value={registerPassword}
                  onChange={(event) => setRegisterPassword(event.target.value)}
                  required
                />
              </label>
              <label>
                Who are you / context for approval
                <textarea
                  value={registerInfoMessage}
                  onChange={(event) => setRegisterInfoMessage(event.target.value)}
                  placeholder="How we know each other, where we met, travel context..."
                  required
                />
              </label>
              <button type="submit" className="solid-btn">
                Request Access
              </button>
            </form>
          </section>

          <section className="panel auth-panel">
            <h2>Admin Login</h2>
            <form onSubmit={handleAdminLogin} className="form-grid">
              <label>
                Username
                <input
                  value={adminUsername}
                  onChange={(event) => setAdminUsername(event.target.value)}
                  required
                />
              </label>
              <label>
                Password
                <input
                  type="password"
                  value={adminPassword}
                  onChange={(event) => setAdminPassword(event.target.value)}
                  required
                />
              </label>
              <button type="submit" className="solid-btn">
                Enter Admin Mode
              </button>
            </form>
          </section>
        </main>
      ) : (
        <main className={`app-layout ${session.kind === "admin" ? "admin-open" : ""}`}>
          {session.kind === "admin" && (
            <aside className="panel admin-panel">
              <div className="tab-row">
                <button
                  type="button"
                  onClick={() => setAdminTab("posts")}
                  className={adminTab === "posts" ? "tab-btn active" : "tab-btn"}
                >
                  Posts
                </button>
                <button
                  type="button"
                  onClick={() => setAdminTab("users")}
                  className={adminTab === "users" ? "tab-btn active" : "tab-btn"}
                >
                  User Management
                </button>
              </div>

              {adminTab === "posts" ? (
                <div className="admin-section">
                  <h2>{editingPostId ? "Edit Post" : "New Post"}</h2>
                  <form className="form-grid" onSubmit={handlePostSubmit}>
                    <label>
                      Location name
                      <input
                        value={postDraft.locationName}
                        onChange={(event) =>
                          setPostDraft((current) => ({ ...current, locationName: event.target.value }))
                        }
                        placeholder="Lisbon, Portugal"
                        required
                      />
                    </label>
                    <div className="dual-grid">
                      <label>
                        Latitude
                        <input
                          value={postDraft.lat}
                          onChange={(event) =>
                            setPostDraft((current) => ({ ...current, lat: event.target.value }))
                          }
                          placeholder="38.7223"
                          required
                        />
                      </label>
                      <label>
                        Longitude
                        <input
                          value={postDraft.lng}
                          onChange={(event) =>
                            setPostDraft((current) => ({ ...current, lng: event.target.value }))
                          }
                          placeholder="-9.1393"
                          required
                        />
                      </label>
                    </div>
                    <label>
                      Post text
                      <textarea
                        value={postDraft.text}
                        onChange={(event) => setPostDraft((current) => ({ ...current, text: event.target.value }))}
                        placeholder="Short update from this location..."
                        required
                      />
                    </label>
                    <label>
                      Image URLs (comma or newline separated)
                      <textarea
                        value={postDraft.imageLinks}
                        onChange={(event) =>
                          setPostDraft((current) => ({ ...current, imageLinks: event.target.value }))
                        }
                        placeholder="https://.../photo1.jpg"
                      />
                    </label>
                    <label>
                      Upload image(s) to R2
                      <input type="file" accept="image/*" multiple onInput={handleImageUpload} />
                    </label>
                    {isUploadingImage && <p className="muted">Uploading image...</p>}
                    {allDraftImages.length > 0 && (
                      <div className="upload-strip">
                        {allDraftImages.map((image) => (
                          <figure key={image}>
                            <img src={image} alt="Uploaded preview" />
                            <button type="button" onClick={() => removeDraftImage(image)}>
                              Remove
                            </button>
                          </figure>
                        ))}
                      </div>
                    )}
                    <div className="action-row">
                      <button type="submit" className="solid-btn" disabled={isSavingPost}>
                        {isSavingPost ? "Saving..." : editingPostId ? "Save Changes" : "Publish Post"}
                      </button>
                      {editingPostId && (
                        <button type="button" className="ghost-btn" onClick={resetPostForm}>
                          Cancel Edit
                        </button>
                      )}
                    </div>
                  </form>

                  <div className="admin-list">
                    <h3>Existing Posts</h3>
                    {isAdminLoading && <p className="muted">Loading admin data...</p>}
                    {adminPosts.map((post) => (
                      <div key={post.id} className="admin-row">
                        <div>
                          <p>{post.locationName}</p>
                          <small>{formatDate(post.createdAt)}</small>
                        </div>
                        <div className="inline-actions">
                          <button type="button" onClick={() => startEditPost(post)}>
                            Edit
                          </button>
                          <button type="button" onClick={() => void handleDeletePost(post.id, post.locationName)}>
                            Delete
                          </button>
                        </div>
                      </div>
                    ))}
                  </div>
                </div>
              ) : (
                <div className="admin-section">
                  <h2>Pending Requests</h2>
                  {isAdminLoading && <p className="muted">Loading user requests...</p>}
                  {pendingUsers.length === 0 && <p className="muted">No pending users.</p>}
                  {pendingUsers.map((user) => (
                    <article key={user.id} className="user-card">
                      <p>
                        <strong>{user.nickname}</strong> requested {formatDate(user.createdAt)}
                      </p>
                      <p className="user-info">{user.infoMessage}</p>
                      <div className="inline-actions">
                        <button type="button" onClick={() => void handleApproveUser(user.id)}>
                          Approve
                        </button>
                        <button type="button" onClick={() => void handleRemoveUser(user.id, user.nickname)}>
                          Delete
                        </button>
                      </div>
                    </article>
                  ))}
                  <h2>Approved Users</h2>
                  {approvedUsers.length === 0 && <p className="muted">No approved users yet.</p>}
                  {approvedUsers.map((user) => (
                    <article key={user.id} className="user-card">
                      <p>
                        <strong>{user.nickname}</strong> approved{" "}
                        {user.approvedAt ? formatDate(user.approvedAt) : "recently"}
                      </p>
                      <p className="user-info">{user.infoMessage}</p>
                      <div className="inline-actions">
                        <button type="button" onClick={() => void handleRevokeUser(user.id)}>
                          Revoke
                        </button>
                        <button type="button" onClick={() => void handleRemoveUser(user.id, user.nickname)}>
                          Delete
                        </button>
                      </div>
                    </article>
                  ))}
                </div>
              )}
            </aside>
          )}

          <section className="panel feed-panel">
            <div className="feed-header">
              <h2>Latest From The Road</h2>
              <p>{posts.length} loaded entries</p>
            </div>

            {isFeedLoading && <p className="muted">Loading posts...</p>}
            {!isFeedLoading && !newestPost && <p className="muted">No posts yet.</p>}

            {newestPost && (
              <div className="feed-block">
                <p className="block-label">Newest</p>
                <PostCard post={newestPost} newest />
              </div>
            )}

            {historyPosts.length > 0 && (
              <div className="feed-block">
                <p className="block-label">History</p>
                <div className="history-list">
                  {historyPosts.map((post) => (
                    <PostCard key={post.id} post={post} newest={false} />
                  ))}
                </div>
              </div>
            )}

            {nextCursor && (
              <button type="button" className="solid-btn load-btn" onClick={() => void handleLoadMore()} disabled={isLoadingMore}>
                {isLoadingMore ? "Loading..." : "Load Older Entries"}
              </button>
            )}
          </section>
        </main>
      )}
    </div>
  );
}

export default App;
